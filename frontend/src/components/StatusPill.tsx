import { statusInfo } from "../lib/status";

export default function StatusPill({ status }: { status: string }) {
  const { label, tone } = statusInfo(status);

  return <span className={`status status--${tone}`}>{label}</span>;
}
