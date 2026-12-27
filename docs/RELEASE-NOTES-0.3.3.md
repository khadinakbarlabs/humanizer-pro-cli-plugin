# Humanizer PRO 0.3.3

Update from any earlier version. Earlier versions cannot read the service's current rewrite or balance replies.

- **Paid rewrites are shown again.** Earlier versions required reply fields that the service no longer sends. A completed rewrite was charged, then reported as "Invalid operation result". The text is now always shown. If some usage details are missing, a notice asks you to check your balance.
- **Long rewrites are not cut off.** The command waits up to 190 seconds for a rewrite. It used to stop after 60 seconds, while the service can work for up to 180.
- **Balance checks work again** with the service's current reply.
- **Clearer advice after a broken reply.** The error now tells you to check your history and balance before trying again.
- **`--style` has no effect.** The service no longer uses writing styles. The option is still accepted so existing commands keep working.

If an earlier version showed an error after a rewrite, look in your Humanizer PRO history. The service normally saves the rewritten text there.
