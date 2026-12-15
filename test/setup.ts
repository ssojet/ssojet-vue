import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach } from 'vitest'

// Unmount every wrapper after each test: this also stops each SSOJet plugin
// (listeners, timers), so no test leaks into the next.
enableAutoUnmount(afterEach)
afterEach(() => {
  // The SSR tests run in plain Node, where there is no window.
  if (typeof window !== 'undefined') window.sessionStorage.clear()
})
