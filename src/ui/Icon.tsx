type IconProps = {
  src: string
  size: number
}

export function Icon({ src, size }: IconProps) {
  return <img src={src} alt="" width={size} height={size} draggable={false} />
}
