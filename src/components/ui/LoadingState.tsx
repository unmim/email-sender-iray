import Spinner from "./Spinner";

interface LoadingStateProps {
  className?: string;
}

export default function LoadingState({ className = "" }: LoadingStateProps) {
  return (
    <div className={`flex items-center justify-center py-12 ${className}`}>
      <Spinner />
    </div>
  );
}
