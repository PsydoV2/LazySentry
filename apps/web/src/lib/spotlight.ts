// Pointer-following glow for `.spotlight` surfaces (project cards, the fleet
// pulse strip) — the same effect the marketing site uses on its feature
// cards. One delegated listener for the whole app instead of a handler per
// card: it only writes two CSS custom properties, the glow itself is pure
// CSS (styles.css, "spotlight"), so it costs nothing while the pointer is
// elsewhere and needs no React state.

export function installSpotlight(): void {
  if (window.matchMedia?.('(hover: none)').matches) return;

  document.addEventListener(
    'pointermove',
    (event) => {
      const card = (event.target as Element | null)?.closest?.<HTMLElement>('.spotlight');
      if (!card) return;
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${event.clientX - rect.left}px`);
      card.style.setProperty('--my', `${event.clientY - rect.top}px`);
    },
    { passive: true },
  );
}
