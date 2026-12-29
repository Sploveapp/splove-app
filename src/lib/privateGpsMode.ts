export function isPrivateGpsEnabled(): boolean {
  const mode = import.meta.env.MODE;
  const test = mode === "splove-gps-test";
  const enabled = import.meta.env.VITE_PRIVATE_GPS === "1";

  if (!test && !enabled) return false;

  if (!test && mode !== "production") {
    throw new Error("Invalid private GPS build mode");
  }

  const host = test
    ? "mdutrpmgxxbisjhaygzh.supabase.co"
    : "qkcmtnhkfhxnfsbybugf.supabase.co";

  const actual = import.meta.env.VITE_SUPABASE_URL?.trim();

  if (actual !== "https:" + "//" + host) {
    throw new Error("Private GPS: unauthorized server");
  }

  return true;
}
