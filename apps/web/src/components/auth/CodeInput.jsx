import { inputClass } from './AuthLayout.jsx';

/** 6-digit authenticator code field: numeric keyboard, OS one-time-code autofill. */
export default function CodeInput({ value, onChange, autoFocus = true, id = 'code' }) {
  return (
    <input
      id={id}
      name="code"
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="\d{6}"
      maxLength={6}
      autoFocus={autoFocus}
      placeholder="123456"
      aria-label="6-digit code"
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
      className={`${inputClass} text-center font-mono text-2xl tracking-[0.5em]`}
    />
  );
}
