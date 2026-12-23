interface SectionHeaderProps {
  icon: string;
  title: string;
  hint?: string;
}

export function SectionHeader({ icon, title, hint }: SectionHeaderProps) {
  return (
    <div className="mb-4 flex items-center gap-2">
      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50">
        <i className={`fa-solid ${icon} text-sm text-[var(--color-accent)]`} />
      </div>
      <div>
        <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
        {hint && <p className="text-xs text-gray-500">{hint}</p>}
      </div>
    </div>
  );
}
