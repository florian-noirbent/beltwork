import { DEFAULT_API_URL, resolveApiBaseUrl } from './apiUrl'

describe('resolveApiBaseUrl', () => {
  it('falls back to the local API when VITE_API_URL is not set', () => {
    expect(resolveApiBaseUrl(undefined)).toBe(DEFAULT_API_URL)
    expect(DEFAULT_API_URL).toBe('http://localhost:3000')
  })

  it('keeps an empty value, so requests go to the origin of the web app', () => {
    expect(resolveApiBaseUrl('')).toBe('')
  })

  it('keeps any other value as it is', () => {
    expect(resolveApiBaseUrl('https://api.example.test')).toBe('https://api.example.test')
  })
})
