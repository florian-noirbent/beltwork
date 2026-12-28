import { useContext } from 'react'
import { ShopContext } from './shopContext'

export function useShop() {
  const context = useContext(ShopContext)
  if (context === null) {
    throw new Error('useShop must be used within ShopProvider')
  }

  return context
}
