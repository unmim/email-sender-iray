interface AuthPanelProps {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export function AuthPanel({ title, subtitle, children, footer }: AuthPanelProps) {
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--color-accent)] text-white font-bold">
            E
          </div>
          <span className="text-xl font-bold text-gray-900">ESIray</span>
        </div>

        <h1 className="mb-1 text-2xl font-bold text-gray-900">{title}</h1>
        {subtitle && <p className="mb-6 text-sm text-gray-500">{subtitle}</p>}

        {children}

        {footer && <div className="mt-6 text-center text-sm text-gray-500">{footer}</div>}
      </div>
    </div>
  );
}
