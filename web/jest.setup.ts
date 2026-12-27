import '@testing-library/jest-dom'

/* jsdom has no IntersectionObserver; framer-motion's whileInView needs one. */
class NoopIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
Object.defineProperty(globalThis, "IntersectionObserver", { writable: true, configurable: true, value: NoopIntersectionObserver });
