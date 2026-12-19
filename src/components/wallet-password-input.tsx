import { check_password } from "@/commands/password";
import { notify } from "@/utils/notify";
import { passwordHint } from "@/utils/password-hint";
import { useCapsLock } from "@/utils/use-caps-lock";
import { PasswordInput } from "@mantine/core";
import { Ref, useRef, useState } from "react";

interface FieldProps {
  value: string;
  onChange: (value: string) => void;
  wrong: boolean;
  inputRef: Ref<HTMLInputElement>;
}

/** Takes its props from `usePasswordCheck().field`. */
export default function WalletPasswordInput({ value, onChange, wrong, inputRef }: FieldProps) {
  const capsLock = useCapsLock();
  return (
    <PasswordInput
      ref={inputRef}
      data-autofocus
      label="Password"
      value={value}
      onChange={(event) => onChange(event.currentTarget.value)}
      {...passwordHint(wrong, capsLock)}
      inputWrapperOrder={["label", "input", "description", "error"]}
      // Room for the line under the field from the start, so the dialog does
      // not move when it appears.
      styles={{ root: { minHeight: 82 } }}
    />
  );
}

export function usePasswordCheck() {
  const [password, setPassword] = useState("");
  const [wrong, setWrong] = useState(false);
  const [checking, setChecking] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  function reset() {
    setPassword("");
    setWrong(false);
  }

  async function verify(): Promise<boolean> {
    if (!password) return false;
    setChecking(true);
    try {
      if (await check_password(password)) return true;
      setWrong(true);
      // Selected, so typing again replaces the rejected password.
      inputRef.current?.focus();
      inputRef.current?.select();
    } catch (error) {
      notify.error(error, "Please try again.", "Couldn't check the password");
    } finally {
      setChecking(false);
    }
    return false;
  }

  const field: FieldProps = {
    value: password,
    onChange: (value) => {
      setPassword(value);
      setWrong(false);
    },
    wrong,
    inputRef,
  };
  return { password, checking, reset, verify, field };
}
