import { iconColor } from './assets.ts'

type IconProps = {
  src: string
  size: number
  height?: number
  className?: string
}

export function Icon({ src, size, height = size, className }: IconProps) {
  const color = iconColor.get(src)
  if (!color) return <img className={className} src={src} alt="" width={size} height={height} draggable={false} />
  const mask = `url("${src}")`
  return (
    <span
      className={className ? `icon ${className}` : 'icon'}
      style={{ width: size, height, backgroundColor: `var(--${color})`, WebkitMaskImage: mask, maskImage: mask }}
    />
  )
}
