import CsvImportCard from "./CsvImportCard";

export default function EmptyOnboarding({
  apiUrl,
  apiKey,
  authToken,
  storeId,
  onStoreIngested,
}) {
  return (
    <section className="space-y-5">
      <div className="rounded-2xl border border-dashed border-line bg-white p-6">
        <h2 className="text-lg font-bold text-ink">
          Your workspace "{storeId}" is ready
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Upload your order history below to see which products bring back repeat buyers, what to bundle together, and who is overdue for a refill.
        </p>
      </div>
      <CsvImportCard
        apiUrl={apiUrl}
        apiKey={apiKey}
        authToken={authToken}
        storeId={storeId}
        onStoreIngested={onStoreIngested}
      />
    </section>
  );
}
