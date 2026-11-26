/**
 * Set a new password with a one-time code.
 *
 * Ported from `edawr-frontend/src/app/signin/reset/ResetPasswordPage.tsx`.
 *
 * The code comes from the shop today — an Admin checks who is asking and reads
 * out an eight-digit code from the console — or, once the store has an SMS
 * provider, from a text. "Text me a code" appears only when
 * `/api/store/config` says `password_reset_by_sms`; until then the screen says
 * where to get a code instead of offering a button that would answer 503.
 *
 * The server counts wrong tries and answers success with a session, exactly
 * as sign-in does, signing every other device out.
 */
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { AuthError, AuthField, AuthShell, AuthSubmit, AuthSwitchLink } from '@/components/auth/AuthShell';
import { toast } from '@/components/ui/toast';
import { useStoreConfig } from '@/hooks/useStoreData';
import { ApiError, NetworkError } from '@/lib/api';
import { requestPasswordResetCode, resetPassword } from '@/lib/customer-api';
import { PASSWORD_HINT, passwordProblem } from '@/lib/password';
import { saveProfile } from '@/lib/profile';
import { safeNext } from '@/lib/redirect';
import { digitsOf, resetCodeProblem } from '@/lib/reset-code';
import { saveSession } from '@/lib/session';
import { isValidIndianMobile } from '@/lib/validation';
import { registerForPushNotifications } from '@/push';

type FieldErrors = { phone?: string; code?: string; password?: string };

const PHONE_PROBLEM = 'Enter a 10-digit mobile number.';

/** The server's sentence when there is one; ours when there is not. */
function messageFor(error: unknown, fallback: string): string {
  return error instanceof ApiError || error instanceof NetworkError ? error.message : fallback;
}

export default function ResetPasswordScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ next?: string }>();
  const next = safeNext(params.next);

  // Null while loading, which reads as "no SMS": the shop route always works,
  // so it is the safe thing to show first.
  const config = useStoreConfig();
  const bySms = Boolean(config?.password_reset_by_sms);

  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sending, setSending] = useState(false);
  const [textedTo, setTextedTo] = useState('');

  async function sendCode() {
    setFailure('');
    if (!isValidIndianMobile(phone)) {
      setErrors({ phone: PHONE_PROBLEM });
      return;
    }
    setErrors({});
    setSending(true);
    try {
      await requestPasswordResetCode(phone.trim());
      setTextedTo(phone.trim());
    } catch (error) {
      setFailure(messageFor(error, 'Could not send a code. Try again in a moment.'));
    } finally {
      setSending(false);
    }
  }

  async function submit() {
    setFailure('');

    const found: FieldErrors = {};
    if (!isValidIndianMobile(phone)) found.phone = PHONE_PROBLEM;
    const codeIssue = resetCodeProblem(code);
    if (codeIssue) found.code = codeIssue;
    const passwordIssue = passwordProblem(password, phone);
    if (passwordIssue) found.password = passwordIssue;
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setSubmitting(true);
    try {
      const session = await resetPassword({
        phone: phone.trim(),
        code: digitsOf(code),
        newPassword: password,
      });
      saveSession(session);
      saveProfile({ name: session.name, phone: session.phone });
      // As on sign-in: the first moment there is an account to attach to.
      void registerForPushNotifications();
      toast.success('Password changed. You are signed in.');
      router.replace(next);
    } catch (error) {
      setFailure(messageFor(error, 'Could not reset your password. Try again in a moment.'));
    } finally {
      setSubmitting(false);
    }
  }

  const busy = submitting || sending;

  return (
    <AuthShell
      title="Reset your password"
      subtitle={
        bySms
          ? 'We will text a code to your number. Enter it here with a new password.'
          : 'Get a reset code from the shop, then choose a new password here.'
      }
      footer={
        <AuthSwitchLink
          href={'/signin?next=' + encodeURIComponent(next)}
          prompt="Remembered it?"
          action="Sign in"
        />
      }
    >
      {!bySms ? (
        <View className="border-border bg-background mb-5 rounded-2xl border px-4 py-3">
          <Text className="text-foreground text-sm font-medium">How to get a code</Text>
          <Text className="text-muted-foreground mt-1 text-sm leading-relaxed">
            Call or visit the shop and ask for a password reset code. We will check it is you, then
            give you an 8-digit code. It works once, for 30 minutes.
          </Text>
        </View>
      ) : null}

      <View className="gap-4">
        <View>
          <AuthField
            label="Mobile number"
            value={phone}
            onChange={setPhone}
            type="tel"
            autoComplete="tel"
            placeholder="98123 45678"
            hint="The number on your account."
            error={errors.phone}
            disabled={busy}
          />
          {bySms ? (
            <View className="mt-2 items-start">
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={() => void sendCode()}
                className={
                  'border-border h-10 justify-center rounded-2xl border px-4 ' +
                  (busy ? 'opacity-60' : '')
                }
              >
                <Text className="text-foreground text-sm font-medium">
                  {sending ? 'Sending…' : textedTo ? 'Text me another code' : 'Text me a code'}
                </Text>
              </Pressable>
              {textedTo ? (
                <Text
                  accessibilityLiveRegion="polite"
                  className="text-muted-foreground mt-2 text-xs"
                >
                  If {textedTo} has an account, a code is on its way. It can take a minute.
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>

        <AuthField
          label="Reset code"
          value={code}
          onChange={setCode}
          keyboardType="number-pad"
          autoComplete="sms-otp"
          placeholder="1234 5678"
          error={errors.code}
          disabled={busy}
        />
        <AuthField
          label="New password"
          value={password}
          onChange={setPassword}
          type="password"
          autoComplete="password-new"
          hint={PASSWORD_HINT}
          error={errors.password}
          disabled={busy}
          onSubmitEditing={() => void submit()}
        />
      </View>

      <AuthError message={failure} />

      <AuthSubmit
        label="Set new password"
        busyLabel="Saving…"
        busy={submitting}
        disabled={sending}
        onPress={() => void submit()}
      />

      <Text className="text-muted-foreground mt-4 text-xs leading-relaxed">
        Using the code signs you out on every other phone or laptop.
      </Text>
    </AuthShell>
  );
}
