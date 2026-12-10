# Use radio choices for the password request verification method

**Status** — Implemented in source.

In the phone ownership confirmation dialog under **Admin → Password Requests**, use one native radio group with **Phone call**, **SMS**, and **WhatsApp**. Select **WhatsApp** each time the dialog opens. The selected method goes into the existing confirmation, which still requires the owner’s attestation and records the method in the existing audit flow.

## Implementation

- Reuse the shared radio group and theme tokens in the phone ownership dialog. Keep its label, standard keyboard navigation, and existing confirmation feedback. Disable the group while confirmation is pending.
- Keep the three choices readable and selectable in the existing mobile and desktop layouts in light and dark themes. Limit the change to the method selector in this dialog and preserve the rest of Password Requests.

## Verification

- Reopen the dialog after selecting another method and verify WhatsApp is selected again. Check keyboard navigation, the required attestation, the submitted method, and the pending controls with synthetic requests.
- Verify the radio group on desktop and mobile in light and dark themes.
