import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

/** 拼接 className，Tailwind 类自动去重合并 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
