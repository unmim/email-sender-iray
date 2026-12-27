type BadgeColor = "green" | "red" | "yellow" | "blue" | "gray" | "indigo";

const colors: Record<BadgeColor, string> = {
  green: "bg-green-100 text-green-800",
  red: "bg-red-100 text-red-800",
  yellow: "bg-yellow-100 text-yellow-800",
  blue: "bg-blue-100 text-blue-800",
  gray: "bg-gray-100 text-gray-600",
  indigo: "bg-indigo-100 text-indigo-800",
};

const dotColors: Record<BadgeColor, string> = {
  green: "bg-green-500",
  red: "bg-red-500",
  yellow: "bg-yellow-500",
  blue: "bg-blue-500",
  gray: "bg-gray-500",
  indigo: "bg-indigo-500",
};

interface BadgeProps {
  children?: React.ReactNode;
  color?: BadgeColor;
  dot?: boolean;
  className?: string;
}

export default function Badge({
  children,
  color = "gray",
  dot = false,
  className = "",
}: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${colors[color] || colors.gray} ${className}`}
    >
      {dot && <span className={`h-1.5 w-1.5 rounded-full ${dotColors[color] || dotColors.gray}`} />}
      {children}
    </span>
  );
}
