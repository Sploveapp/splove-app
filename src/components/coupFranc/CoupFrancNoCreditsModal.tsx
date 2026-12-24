type CoupFrancNoCreditsModalProps = {
  open: boolean;
  onClose: () => void;
  onDiscoverOffers: () => void;
  title: string;
  description: string;
  ctaLabel: string;
  closeLabel: string;
};

export function CoupFrancNoCreditsModal({
  open,
  onClose,
  onDiscoverOffers,
  title,
  description,
  ctaLabel,
  closeLabel,
}: CoupFrancNoCreditsModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-slate-950/60 px-3 pb-0 pt-10 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="coup-franc-no-credits-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="mb-safe w-full max-w-md rounded-t-3xl border border-app-border bg-app-card p-5 shadow-2xl sm:rounded-3xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id="coup-franc-no-credits-title" className="text-center text-base font-semibold text-app-text">
          {title}
        </h2>
        <p className="mt-3 text-center text-[13px] leading-snug text-app-muted">{description}</p>
        <div className="mt-5 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => {
              onClose();
              onDiscoverOffers();
            }}
            className="w-full rounded-xl bg-[#FF1E2D] py-2.5 text-sm font-semibold text-white"
          >
            {ctaLabel}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-xl border border-app-border py-2.5 text-sm font-medium text-app-text"
          >
            {closeLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
