import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import type { RepoColorStyle } from '@shared/settings-types'

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

export function splitFilePath(filePath: string): { dir: string; name: string } {
  const normalized = filePath.replace(/\\/g, '/').replace(/\/+$/, '')
  const idx = normalized.lastIndexOf('/')
  if (idx < 0) return { dir: '', name: normalized }
  return {
    dir: normalized.slice(0, idx),
    name: normalized.slice(idx + 1)
  }
}

export function formatBytes(bytes?: number): string {
  if (bytes === undefined) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export const GRAPH_COLORS = [
  '#6c7bf0', // indigo
  '#3fb950', // emerald
  '#e3b341', // amber
  '#f778ba', // pink
  '#56d4dd', // cyan
  '#bc8cff', // purple
  '#ffa657', // orange
  '#79c0ff'  // sky
]

export function getGraphColor(index: number): string {
  return GRAPH_COLORS[Math.abs(index) % GRAPH_COLORS.length]
}

export function getRepoInitials(name: string): string {
  const cleaned = name.trim()
  if (!cleaned) return 'G'
  const parts = cleaned.split(/[-_\s.]+/).filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  }
  return cleaned.slice(0, 2).toUpperCase()
}

export const REPO_AVATAR_PALETTES: Record<RepoColorStyle, readonly string[]> = {
  elegant: [
    'linear-gradient(135deg, #4b6e9e 0%, #3b3d6e 100%)', // 靛蓝 → 暮紫
    'linear-gradient(135deg, #875976 0%, #48426b 100%)', // 烟玫 → 雾紫
    'linear-gradient(135deg, #3a807d 0%, #2f4d70 100%)', // 松石 → 墨蓝
    'linear-gradient(135deg, #4d7e5c 0%, #2a535e 100%)', // 黛绿 → 沧青
    'linear-gradient(135deg, #9c6d48 0%, #6b3f52 100%)', // 古铜 → 绛梅
    'linear-gradient(135deg, #965668 0%, #4d4269 100%)', // 胭脂 → 茄紫
    'linear-gradient(135deg, #4b7794 0%, #3a456b 100%)', // 晴钢 → 靛夜
    'linear-gradient(135deg, #876182 0%, #48466e 100%)', // 藕荷 → 深蓝紫
    'linear-gradient(135deg, #477d88 0%, #374a6e 100%)', // 瓷青 → 渊蓝
    'linear-gradient(135deg, #76804d 0%, #345c54 100%)', // 橄榄 → 苍松
    'linear-gradient(135deg, #99614b 0%, #663d54 100%)', // 陶棕 → 暗莓
    'linear-gradient(135deg, #637387 0%, #3a3f5c 100%)'  // 银灰蓝 → 静石墨
  ],
  vibrant: [
    'linear-gradient(135deg, #3b82f6 0%, #7c3aed 100%)', // 蔚蓝 → 亮紫
    'linear-gradient(135deg, #f97316 0%, #e11d48 100%)', // 炽橘 → 绯红
    'linear-gradient(135deg, #10b981 0%, #0284c7 100%)', // 翠绿 → 天青
    'linear-gradient(135deg, #06b6d4 0%, #4f46e5 100%)', // 澄青 → 靛蓝
    'linear-gradient(135deg, #ec4899 0%, #7e22ce 100%)', // 品红 → 魅紫
    'linear-gradient(135deg, #f59e0b 0%, #dc2626 100%)', // 琥珀 → 朱红
    'linear-gradient(135deg, #22c55e 0%, #0f766e 100%)', // 鲜绿 → 深碧
    'linear-gradient(135deg, #a855f7 0%, #2563eb 100%)', // 兰紫 → 钴蓝
    'linear-gradient(135deg, #fb7185 0%, #c026d3 100%)', // 桃红 → 洋紫
    'linear-gradient(135deg, #14b8a6 0%, #4338ca 100%)', // 碧青 → 宝蓝
    'linear-gradient(135deg, #f97316 0%, #db2777 100%)', // 橙金 → 莓粉
    'linear-gradient(135deg, #0ea5e9 0%, #6d28d9 100%)'  // 晴空 → 紫罗兰
  ],
  pastel: [
    'linear-gradient(135deg, #6fa6e8 0%, #8b74cf 100%)', // 雾蓝 → 薰衣紫
    'linear-gradient(135deg, #d67e9a 0%, #8c6db8 100%)', // 蔷薇 → 紫藤
    'linear-gradient(135deg, #5fb89c 0%, #5283bd 100%)', // 薄荷 → 晴蓝
    'linear-gradient(135deg, #e09a68 0%, #c2647e 100%)', // 暖杏 → 玫瑰
    'linear-gradient(135deg, #59b3b8 0%, #6776c4 100%)', // 海沫 → 长春花
    'linear-gradient(135deg, #a684d4 0%, #b8628a 100%)', // 丁香 → 浅莓
    'linear-gradient(135deg, #7eb86c 0%, #468f94 100%)', // 柔芽 → 浅碧
    'linear-gradient(135deg, #d4a259 0%, #bf6c68 100%)', // 蜂蜜 → 陶粉
    'linear-gradient(135deg, #689fd6 0%, #7864b5 100%)', // 粉蓝 → 暮紫
    'linear-gradient(135deg, #d68878 0%, #94639c 100%)', // 蜜桃 → 藕紫
    'linear-gradient(135deg, #67ad8e 0%, #5273a6 100%)', // 桉叶 → 灰蓝
    'linear-gradient(135deg, #7789d9 0%, #a86b99 100%)'  // 雾靛 → 烟粉
  ],
  ocean: [
    'linear-gradient(135deg, #0891b2 0%, #1d4ed8 100%)', // 青浪 → 钴蓝
    'linear-gradient(135deg, #059669 0%, #0369a1 100%)', // 翡翠 → 海蓝
    'linear-gradient(135deg, #0284c7 0%, #3730a3 100%)', // 峡湾 → 靛海
    'linear-gradient(135deg, #14b8a6 0%, #166534 100%)', // 碧波 → 松林
    'linear-gradient(135deg, #3b82f6 0%, #4338ca 100%)', // 极蓝 → 午夜靛
    'linear-gradient(135deg, #0d9488 0%, #1e3a5f 100%)', // 潟湖 → 深海蓝
    'linear-gradient(135deg, #10b981 0%, #1e40af 100%)', // 海藻绿 → 皇室蓝
    'linear-gradient(135deg, #0ea5e9 0%, #312e81 100%)', // 冰川青 → 渊紫蓝
    'linear-gradient(135deg, #22a06b 0%, #115e59 100%)', // 苍松 → 寒潭
    'linear-gradient(135deg, #2563eb 0%, #334155 100%)', // 蔚海 → 礁岩灰
    'linear-gradient(135deg, #0ea5a4 0%, #1d4ed8 100%)', // 浅碧 → 深海蔚蓝
    'linear-gradient(135deg, #0f766e 0%, #312e81 100%)'  // 青杉 → 深夜蓝
  ],
  monochrome: [
    'linear-gradient(135deg, #738094 0%, #2c3340 100%)',
    'linear-gradient(135deg, #7a726c 0%, #343b47 100%)',
    'linear-gradient(135deg, #6a7785 0%, #232833 100%)',
    'linear-gradient(135deg, #7c818e 0%, #30343e 100%)',
    'linear-gradient(135deg, #62748a 0%, #2a313d 100%)',
    'linear-gradient(135deg, #807872 0%, #33343c 100%)',
    'linear-gradient(135deg, #6e7b8a 0%, #282f3f 100%)',
    'linear-gradient(135deg, #787f8a 0%, #2d3138 100%)'
  ]
}

export function getRepoGradient(seed: string, style: RepoColorStyle = 'elegant'): string {
  const palette = REPO_AVATAR_PALETTES[style] ?? REPO_AVATAR_PALETTES.elegant
  let hash = 2166136261
  const normalized = seed.trim().toLowerCase()
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const index = (hash >>> 0) % palette.length
  return palette[index]
}
