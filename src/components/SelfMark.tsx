export const SELF_ROW_CLASS = "bg-emerald-50/80 dark:bg-emerald-950/35";

export function SelfMark({ label = "Anda" }: { label?: string }) {
  return (
    <span className="ml-1.5 font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
      ({label})
    </span>
  );
}
