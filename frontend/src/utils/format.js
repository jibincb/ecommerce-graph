export const CSV_TEMPLATE = [
  "order_id,customer_id,order_date,sku,product_name,category,price,unit_cost,qty",
  "ORD-1001,CUST-001,2026-01-10,CLN-01,Vitamin C Gel Cleanser,Skincare,18.00,5.40,1",
  "ORD-1002,CUST-001,2026-02-04,SRM-02,Niacinamide 10% Serum,Skincare,34.00,9.80,1",
  "ORD-1003,CUST-002,2026-01-15,SHP-01,Rosemary Scalp Shampoo,Haircare,22.00,6.60,1",
].join("\n");

export const money = (value) =>
  `₹${Number(value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const percent = (value) => `${Math.round((Number(value) || 0) * 100)}%`;

export const cleanUrl = (url) => (url || "").trim().replace(/\/+$/, "");

export function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function downloadTemplateCsv() {
  const blob = new Blob([CSV_TEMPLATE], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "orders-template.csv";
  link.click();
  URL.revokeObjectURL(url);
}
