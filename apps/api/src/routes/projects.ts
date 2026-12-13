import type { FastifyInstance } from 'fastify';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { recordAuditLog } from '../audit/log.js';
import { requireAuth, requireSameOrigin } from '../auth/session.js';
import { db } from '../db/client.js';
import {
  packages,
  projects,
  projectSections,
  scans,
  secrets,
  vulnerabilities,
} from '../db/schema.js';
import { conflict, notFound } from '../lib/errors.js';
import { cancelScanJob, enqueueScanJob, hasActiveScanJob } from '../queue/jobs.js';
import { recomputeOpenFindingCounts } from '../scan/run-scan.js';
import { scanStateFor, scanStatesByProject } from '../scan/scan-state.js';
import {
  latestInventory,
  projectSubprojects,
  subprojectAttribution,
  subprojectCountsByProject,
} from '../scan/subproject-queries.js';
import {
  toPackageDto,
  toProjectDto,
  toScanDto,
  toSecretDto,
  toVulnerabilityDto,
} from './dto.js';

const projectIdParams = z.object({ id: z.coerce.number().int().positive() });
const vulnIdParams = z.object({ vulnId: z.coerce.number().int().positive() });
const secretIdParams = z.object({ secretId: z.coerce.number().int().positive() });
const suppressionSchema = z.object({ suppressed: z.boolean() });

const triggerScanSchema = z
  .object({
    /**
     * Full rescan (docs/CONCEPT.md 5.4/8.2): ignore last_scanned_commit_sha
     * and walk the whole history again instead of only new commits.
     */
    full: z.boolean().optional(),
  })
  .optional();

const settingsSchema = z
  .object({
    scanSecretsEnabled: z.boolean().optional(),
    verifySecretsEnabled: z.boolean().optional(),
    // Dashboard organization (not in docs/CONCEPT.md). Mutually exclusive:
    // applying one clears the other, enforced below rather than here since
    // it depends on the project's current state.
    pinned: z.boolean().optional(),
    sectionId: z.number().int().positive().nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'No settings to update',
  });

const reorderSchema = z
  .object({
    ids: z.array(z.number().int().positive()).min(1),
    pinned: z.boolean().default(false),
    sectionId: z.number().int().positive().nullable().default(null),
  })
  .refine((data) => !(data.pinned && data.sectionId !== null), {
    message: 'A project cannot be pinned and placed in a section at the same time',
  });

/**
 * Next free slot at the end of a dashboard group — used whenever a project's
 * placement changes outside of drag-and-drop (pin toggle, move-to-section),
 * which has no natural drop position of its own.
 */
function nextGroupSortOrder(pinned: boolean, sectionId: number | null): number {
  const condition = pinned
    ? eq(projects.pinned, true)
    : sectionId !== null
      ? eq(projects.sectionId, sectionId)
      : and(eq(projects.pinned, false), isNull(projects.sectionId));
  const row = db
    .select({ max: sql<number | null>`max(${projects.sortOrder})` })
    .from(projects)
    .where(condition)
    .get();
  return (row?.max ?? -1) + 1;
}

type ProjectRow = typeof projects.$inferSelect;

/** Resolves the :id route param to an existing project row, or throws. */
function requireProject(rawParams: unknown): ProjectRow {
  const { id } = projectIdParams.parse(rawParams);
  const project = db.select().from(projects).where(eq(projects.id, id)).get();
  if (!project) throw notFound('Project not found');
  return project;
}

/** Row shape shared by the list and single-project queries below. */
function selectProjectsWithLastScanError() {
  return db
    .select({ project: projects, lastScanErrorMessage: scans.errorMessage })
    .from(projects)
    .leftJoin(scans, eq(projects.lastScanId, scans.id));
}

/** Every project as the dashboard shows it (GET /api/projects, reorder). */
function listProjectDtos() {
  const states = scanStatesByProject();
  const subprojectCounts = subprojectCountsByProject();
  return selectProjectsWithLastScanError()
    .all()
    .map((row) =>
      toProjectDto(
        row.project,
        states.get(row.project.id) ?? 'idle',
        row.lastScanErrorMessage,
        subprojectCounts.get(row.project.id) ?? 0,
      ),
    );
}

export function registerProjectRoutes(app: FastifyInstance): void {
  app.get('/api/projects', async (request) => {
    requireAuth(request);
    return listProjectDtos();
  });

  app.get('/api/projects/:id', async (request) => {
    requireAuth(request);
    const project = requireProject(request.params);
    const row = selectProjectsWithLastScanError()
      .where(eq(projects.id, project.id))
      .get();
    return toProjectDto(
      project,
      scanStateFor(project.id),
      row?.lastScanErrorMessage ?? null,
      subprojectCountsByProject().get(project.id) ?? 0,
    );
  });

  app.patch('/api/projects/:id', async (request) => {
    requireAuth(request);
    requireSameOrigin(request);
    const project = requireProject(request.params);
    const input = settingsSchema.parse(request.body);

    const set: Partial<typeof projects.$inferInsert> = {};
    if (input.scanSecretsEnabled !== undefined) {
      set.scanSecretsEnabled = input.scanSecretsEnabled;
    }
    if (input.verifySecretsEnabled !== undefined) {
      set.verifySecretsEnabled = input.verifySecretsEnabled;
    }

    // Pinned and sectioned are mutually exclusive placements — applying one
    // clears the other rather than leaving stale state that only shows up
    // once the project is un-pinned or removed from the section again.
    let nextPinned = project.pinned;
    let nextSectionId = project.sectionId;
    if (input.pinned !== undefined) {
      nextPinned = input.pinned;
      if (input.pinned) nextSectionId = null;
    }
    if (input.sectionId !== undefined) {
      nextSectionId = input.sectionId;
      if (input.sectionId !== null) nextPinned = false;
    }
    if (input.sectionId != null) {
      const section = db
        .select()
        .from(projectSections)
        .where(eq(projectSections.id, input.sectionId))
        .get();
      if (!section) throw notFound('Section not found');
    }
    if (nextPinned !== project.pinned || nextSectionId !== project.sectionId) {
      set.pinned = nextPinned;
      set.sectionId = nextSectionId;
      // No drop position to honor here (this is the pin button / a
      // move-to-section menu action, not a drag), so land at the end.
      set.sortOrder = nextGroupSortOrder(nextPinned, nextSectionId);
    }

    const updated = db
      .update(projects)
      .set(set)
      .where(eq(projects.id, project.id))
      .returning()
      .get();
    const lastScan = selectProjectsWithLastScanError().where(eq(projects.id, project.id)).get();
    return toProjectDto(
      updated,
      scanStateFor(project.id),
      lastScan?.lastScanErrorMessage ?? null,
      subprojectCountsByProject().get(project.id) ?? 0,
    );
  });

  /**
   * Persists a drag-and-drop move: `ids` is the complete new ordering of one
   * dashboard group (pinned, a specific section, or the leftover group when
   * `sectionId` is null) — every listed project is placed in that group at
   * its index, whether it was already there or is arriving from another
   * group in the same drop.
   */
  app.post('/api/projects/reorder', async (request) => {
    requireAuth(request);
    requireSameOrigin(request);
    const input = reorderSchema.parse(request.body);

    if (input.sectionId !== null) {
      const section = db
        .select()
        .from(projectSections)
        .where(eq(projectSections.id, input.sectionId))
        .get();
      if (!section) throw notFound('Section not found');
    }

    const existing = new Set(
      db.select({ id: projects.id }).from(projects).all().map((row) => row.id),
    );
    for (const id of input.ids) {
      if (!existing.has(id)) throw notFound(`Project ${id} not found`);
    }

    db.transaction((tx) => {
      input.ids.forEach((id, index) => {
        tx.update(projects)
          .set({ pinned: input.pinned, sectionId: input.sectionId, sortOrder: index })
          .where(eq(projects.id, id))
          .run();
      });
    });

    return listProjectDtos();
  });

  app.get('/api/projects/:id/scans', async (request) => {
    requireAuth(request);
    const project = requireProject(request.params);
    return db
      .select()
      .from(scans)
      .where(eq(scans.projectId, project.id))
      .orderBy(desc(scans.id))
      .all()
      .map(toScanDto);
  });

  app.post(
    '/api/projects/:id/scans',
    {
      // Keeps a frontend bug or a hijacked session from flooding the worker
      // with jobs (docs/CONCEPT.md 6.2).
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      requireAuth(request);
      requireSameOrigin(request);
      const project = requireProject(request.params);
      const input = triggerScanSchema.parse(request.body) ?? {};
      if (hasActiveScanJob(project.id)) {
        throw conflict(
          'SCAN_ALREADY_QUEUED',
          'A scan for this project is already queued or running',
        );
      }
      // The flag rides along in the job payload instead of resetting
      // last_scanned_commit_sha here: a queued job that never runs must not
      // leave the project in a state that silently changes the next scan.
      const job = enqueueScanJob({
        projectId: project.id,
        trigger: 'manual',
        ...(input.full ? { fullRescan: true } : {}),
      });
      recordAuditLog(request, {
        action: 'scan.trigger',
        resourceType: 'project',
        resourceId: project.id,
        meta: { fullName: project.fullName, full: input.full ?? false },
      });
      return reply.status(202).send({ jobId: job.id, status: job.status });
    },
  );

  app.post(
    '/api/projects/:id/scans/cancel',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      requireAuth(request);
      requireSameOrigin(request);
      const project = requireProject(request.params);
      const result = cancelScanJob(project.id);
      if (result === 'not_found') {
        throw notFound('No active scan to cancel');
      }
      recordAuditLog(request, {
        action: 'scan.cancel',
        resourceType: 'project',
        resourceId: project.id,
        meta: { fullName: project.fullName },
      });
      return reply.status(result === 'cancelled' ? 200 : 202).send({ status: result });
    },
  );

  app.delete('/api/projects/:id', async (request, reply) => {
    requireAuth(request);
    requireSameOrigin(request);
    const project = requireProject(request.params);
    // Scans, packages and findings cascade from the project row.
    db.delete(projects).where(eq(projects.id, project.id)).run();
    recordAuditLog(request, {
      action: 'project.delete',
      resourceType: 'project',
      resourceId: project.id,
      meta: { fullName: project.fullName },
    });
    return reply.status(204).send();
  });

  /**
   * The dependency inventory (docs/CONCEPT.md 8.2). Package rows are a
   * per-scan snapshot, so this returns the newest scan that actually produced
   * one — not necessarily the newest scan, which may have failed or found no
   * lockfiles at all.
   */
  app.get('/api/projects/:id/packages', async (request) => {
    requireAuth(request);
    const project = requireProject(request.params);

    return latestInventory(project.id).map((row) => toPackageDto(row));
  });

  /**
   * Monorepo view: one entry per directory with its own lockfile in the
   * latest inventory, with the open findings attributed to it.
   */
  app.get('/api/projects/:id/subprojects', async (request) => {
    requireAuth(request);
    const project = requireProject(request.params);
    return projectSubprojects(project.id);
  });

  app.get('/api/projects/:id/vulnerabilities', async (request) => {
    requireAuth(request);
    const project = requireProject(request.params);
    // Left join: the package row a finding pointed at belongs to one scan and
    // may be gone, while the finding itself lives on (docs/CONCEPT.md 4.1).
    const attribution = subprojectAttribution(project.id);
    return db
      .select({ vulnerability: vulnerabilities, package: packages })
      .from(vulnerabilities)
      .leftJoin(packages, eq(vulnerabilities.packageId, packages.id))
      .where(eq(vulnerabilities.projectId, project.id))
      .orderBy(desc(vulnerabilities.cvssScore))
      .all()
      .map((row) =>
        toVulnerabilityDto(
          row.vulnerability,
          row.package,
          attribution.forVulnerability(row.vulnerability, row.package),
        ),
      );
  });

  app.get('/api/projects/:id/secrets', async (request) => {
    requireAuth(request);
    const project = requireProject(request.params);
    // The `secrets` row itself never holds the raw value (docs/CONCEPT.md
    // 4.3) — selecting the whole row and returning it is safe, unlike the
    // equivalent for a hypothetical raw-secret column.
    const attribution = subprojectAttribution(project.id);
    return db
      .select()
      .from(secrets)
      .where(eq(secrets.projectId, project.id))
      .orderBy(desc(secrets.isVerified), desc(secrets.id))
      .all()
      .map((row) => toSecretDto(row, attribution.forFile(row.filePath)));
  });

  /**
   * Suppression (roadmap Phase 3, docs/CONCEPT.md 2.3): a durable per-finding
   * mute, distinct from the scan-reconciliation-driven `status`. Recomputes
   * the project's denormalized counters immediately so the dashboard card
   * reflects the change without waiting for the next scan.
   */
  app.patch('/api/projects/:id/vulnerabilities/:vulnId', async (request) => {
    requireAuth(request);
    requireSameOrigin(request);
    const project = requireProject(request.params);
    const { vulnId } = vulnIdParams.parse(request.params);
    const input = suppressionSchema.parse(request.body);

    const vuln = db
      .select()
      .from(vulnerabilities)
      .where(and(eq(vulnerabilities.id, vulnId), eq(vulnerabilities.projectId, project.id)))
      .get();
    if (!vuln) throw notFound('Vulnerability not found');

    const updated = db
      .update(vulnerabilities)
      .set({ suppressedAt: input.suppressed ? new Date() : null })
      .where(eq(vulnerabilities.id, vulnId))
      .returning()
      .get();

    db.update(projects)
      .set(recomputeOpenFindingCounts(project.id))
      .where(eq(projects.id, project.id))
      .run();

    const pkg = updated.packageId
      ? (db.select().from(packages).where(eq(packages.id, updated.packageId)).get() ?? null)
      : null;
    return toVulnerabilityDto(
      updated,
      pkg,
      subprojectAttribution(project.id).forVulnerability(updated, pkg),
    );
  });

  app.patch('/api/projects/:id/secrets/:secretId', async (request) => {
    requireAuth(request);
    requireSameOrigin(request);
    const project = requireProject(request.params);
    const { secretId } = secretIdParams.parse(request.params);
    const input = suppressionSchema.parse(request.body);

    const secret = db
      .select()
      .from(secrets)
      .where(and(eq(secrets.id, secretId), eq(secrets.projectId, project.id)))
      .get();
    if (!secret) throw notFound('Secret not found');

    const updated = db
      .update(secrets)
      .set({ suppressedAt: input.suppressed ? new Date() : null })
      .where(eq(secrets.id, secretId))
      .returning()
      .get();

    db.update(projects)
      .set(recomputeOpenFindingCounts(project.id))
      .where(eq(projects.id, project.id))
      .run();

    return toSecretDto(updated, subprojectAttribution(project.id).forFile(updated.filePath));
  });
}
