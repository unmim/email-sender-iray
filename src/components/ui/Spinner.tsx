type SpinnerSize = "sm" | "md" | "lg";

interface SpinnerProps {
  size?: SpinnerSize;
  className?: string;
}

export default function Spinner({ size = "md", className = "" }: SpinnerProps) {
  const sizes: Record<SpinnerSize, string> = {
    sm: "h-4 w-4",
    md: "h-6 w-6",
    lg: "h-8 w-8",
  };
  return (
    <i
      role="status"
      aria-label="Loading"
      className={`fa-solid fa-circle-notch fa-spin text-[var(--color-accent)] ${sizes[size]} ${className}`}
    />
  );
}
