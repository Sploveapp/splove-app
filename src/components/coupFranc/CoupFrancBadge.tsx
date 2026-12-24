/** Badge discret « Coup franc » pour messagerie / réception. */
export function CoupFrancBadge({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-zinc-800/90 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-200 ring-1 ring-white/10">
      <span aria-hidden>⚽</span>
      <span>{label}</span>
    </span>
  );
}
