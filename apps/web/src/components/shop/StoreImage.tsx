/** The art of a product. It is decorative: the name of the product stands next to it. */
export function StoreImage({ src }: { src: string }) {
  return (
    <img src={src} alt="" className="aspect-video w-full rounded-xl bg-slate-950/60 object-cover" />
  )
}
