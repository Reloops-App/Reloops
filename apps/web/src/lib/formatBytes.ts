export function formatBytes(bytes: number) {
  if (!bytes) return "0 B"
  const k = 1024
  const sizes = ["B", "KB", "MB", "GB", "TB"]
  let i = Math.max(0, Math.floor(Math.log(bytes) / Math.log(k)))
  if (i < sizes.length - 1 && parseFloat((bytes / Math.pow(k, i)).toFixed(2)) >= k) {
    i += 1
  }
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`
}
