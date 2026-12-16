export default function PageHeader({ title, purpose, action }) {
  return (
    <div className="rounded-2xl border border-line bg-white px-5 py-4 sm:px-6">
      <h2 className="text-base font-bold text-ink">{title}</h2>
      <p className="mt-1 text-sm text-muted">{purpose}</p>
      {action && (
        <p className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-mint/70 px-3 py-1 text-xs font-medium text-pine-dark">
          <span className="font-semibold">What to do:</span> {action}
        </p>
      )}
    </div>
  );
}
