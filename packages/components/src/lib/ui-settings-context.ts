/**
 * Vue provide/inject bridge for the durable UI settings store.
 *
 * Every viewer / drawer asks for the store through {@link useUiSettingsStore} instead of
 * importing module singletons, so isolated component tests can mount with their own store (and
 * without one, where the localStorage fallback applies). `hasInjectionContext()` keeps direct
 * composable calls outside a component (tests, plain modules) warning-free.
 */

import { type InjectionKey, hasInjectionContext, inject, provide } from 'vue'
import type { UiSettingsStore } from './ui-settings'

export const UI_SETTINGS_KEY: InjectionKey<UiSettingsStore> = Symbol('mt-ui-settings')

/** Provide the shell store to descendants and return it for chaining. */
export function provideUiSettings(store: UiSettingsStore): UiSettingsStore {
  provide(UI_SETTINGS_KEY, store)
  return store
}

/** The provided store, or `null` when rendered without a provider. */
export function useUiSettingsStore(): UiSettingsStore | null {
  if (!hasInjectionContext()) return null
  return inject(UI_SETTINGS_KEY, null)
}
