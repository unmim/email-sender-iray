type AlertVariant = "error" | "success" | "warning" | "info";

const variants: Record<AlertVariant, string> = {
  error: "bg-red-50 border-red-200 text-red-800",
  success: "bg-green-50 border-green-200 text-green-800",
  warning: "bg-yellow-50 border-yellow-200 text-yellow-800",
  info: "bg-blue-50 border-blue-200 text-blue-800",
};

const icons: Record<AlertVariant, string> = {
  error: "fa-circle-exclamation",
  success: "fa-circle-check",
  warning: "fa-triangle-exclamation",
  info: "fa-circle-info",
};

interface AlertProps {
  variant?: AlertVariant;
  title?: string;
  children?: React.ReactNode;
  className?: string;
}

export default function Alert({ variant = "info", title, children, className = "" }: AlertProps) {
  return (
    <div
      className={`rounded-lg border p-4 ${variants[variant]} ${className}`}
      role={variant === "error" || variant === "warning" ? "alert" : "status"}
    >
      <div className="flex items-start gap-3">
        <i className={`fa-solid ${icons[variant]} mt-0.5`} aria-hidden="true" />
        <div className="flex-1 min-w-0">
          {title && <div className="font-medium text-sm">{title}</div>}
          {children && <div className="text-sm mt-1">{children}</div>}
        </div>
      </div>
    </div>
  );
}
