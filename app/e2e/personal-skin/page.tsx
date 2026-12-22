import { notFound } from 'next/navigation'
import PersonalSkinCard from '@/components/settings/PersonalSkinCard'

/** Dev-only: the Settings "My skin" card on its own, for looking at its states without signing in. */
export default function PersonalSkinHarnessPage() {
  if (process.env.NODE_ENV === 'production') notFound()
  return (
    <main className="mx-auto max-w-xl p-4" data-testid="personal-skin-harness">
      <PersonalSkinCard />
    </main>
  )
}
