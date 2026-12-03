import type { Metadata } from "next"
import { AccountApp } from "@/components/account/account-app"

export const metadata: Metadata = {
  title: "Player key",
  description: "Make a player key to post weekly rounds under a name and back up careers. No email, no password.",
}

export default function AccountPage() {
  return <AccountApp />
}
