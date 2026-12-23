interface ActionButtonProps {
  icon: string;
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  hint?: string;
}

export function ActionButton({
  icon,
  label,
  onClick,
  danger = false,
  disabled = false,
  hint,
}: ActionButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={disabled ? (hint ?? label) : label}
      aria-label={label}
      disabled={disabled}
      className={`rounded-lg p-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        danger
          ? "text-gray-500 hover:bg-red-50 hover:text-red-600"
          : "text-gray-500 hover:bg-gray-100 hover:text-[var(--color-accent)]"
      }`}
    >
      <i className={`fa-solid ${icon} text-xs`} aria-hidden="true" />
    </button>
  );
}
