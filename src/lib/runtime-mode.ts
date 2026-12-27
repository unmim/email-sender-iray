export function isDevelopmentMode(): boolean {
  return typeof process !== "undefined" && process.env?.NODE_ENV === "development";
}
