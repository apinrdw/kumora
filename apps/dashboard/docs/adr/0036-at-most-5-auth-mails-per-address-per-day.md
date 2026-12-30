# At most 5 auth mails per address per day

Better Auth's per-IP limits slow one client but don't stop one inbox being flooded from many IPs. At most 5 auth mails go to an address per day, whatever asked for them, counted in D1 beside those limits: to verify it, reset or set its password, change the account's email or delete the account. The cap protects the inbox and keeps the sender's daily allowance. An address that has had its five gets no link of any kind until a day after the first, and only a resent verification mail answers that it was refused.

Sites:

- `apps/dashboard/src/server/auth/mail-cap.ts`

Source: apinrdw/kumora#71, apinrdw/kumora#76
