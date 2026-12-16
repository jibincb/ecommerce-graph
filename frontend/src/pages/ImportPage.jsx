import CsvImportCard from "../components/CsvImportCard";
import PageHeader from "../components/PageHeader";

export default function ImportPage({
  apiUrl,
  apiKey,
  authToken,
  storeId,
  onStoreIngested,
}) {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Import Store Orders"
        purpose="Upload a fresh order export or merge new monthly orders from Shopify, WooCommerce, or Excel to keep your product and customer insights up to date."
        action="Drop your CSV or Excel file below—freebies, gift cards, and shipping protection are automatically filtered out."
      />
      <CsvImportCard
        apiUrl={apiUrl}
        apiKey={apiKey}
        authToken={authToken}
        storeId={storeId}
        onStoreIngested={onStoreIngested}
      />
    </div>
  );
}
