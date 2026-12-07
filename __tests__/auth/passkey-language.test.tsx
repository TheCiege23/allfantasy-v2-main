import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import PasskeyOffer from '@/components/auth/PasskeyOffer'
import PasskeySignInButton from '@/components/auth/PasskeySignInButton'

vi.mock('@/lib/auth/passkey-client', () => ({
  canUsePasskeys: async () => true,
  deviceUnlockName: () => 'your fingerprint',
  signInWithPasskey: async () => ({ ok: false, error: 'Unable to complete the requested operation.' }),
}))

describe('passkey sign-in copy', () => {
  it('keeps the password follow-up in Spanish and continues when dismissed', async () => {
    const onDone = vi.fn()
    render(<PasskeyOffer onDone={onDone} language="es" />)

    expect(await screen.findByRole('heading', { name: '¿Iniciar sesión con tu huella digital la próxima vez?' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ahora no' }))
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('keeps the Spanish sign-in recovery message in Spanish', async () => {
    render(<PasskeySignInButton callbackUrl="/core" language="es" />)

    fireEvent.click(await screen.findByRole('button', { name: 'Inicia sesión con tu huella digital' }))
    expect((await screen.findByRole('alert')).textContent).toBe('No se pudo iniciar sesión con esa clave. Prueba otro método.')
  })
})
