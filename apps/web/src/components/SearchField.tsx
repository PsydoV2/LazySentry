// Search input with a leading icon and a clear button — the same field the
// import dialog uses, for tab toolbars.

import { useRef } from 'react';
import { IconSearch, IconX } from './icons';

export function SearchField({
  value,
  onChange,
  placeholder,
  ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <label className="search-field">
      <IconSearch className="search-field-icon" />
      <input
        ref={inputRef}
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
      {value && (
        <button
          type="button"
          className="search-field-clear"
          aria-label="Clear search"
          onClick={() => {
            onChange('');
            inputRef.current?.focus();
          }}
        >
          <IconX />
        </button>
      )}
    </label>
  );
}
