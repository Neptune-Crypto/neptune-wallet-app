// Whether the Send form holds recipients the user entered. The payment link
// dialog, outside the page, says so before filling it in.
let filled = false;

export function isSendFilled() {
  return filled;
}

export function setSendFilled(value: boolean) {
  filled = value;
}
