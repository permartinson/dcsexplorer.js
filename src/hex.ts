/** How track numbers and addresses are written in texts and file names. */
export const formatTrackNumber = (number: number) => toHex(number, 4);

/** The name of a sound without a name of its own: its address with 6 digits, as in `12B4EC`. */
export const formatAddress = (address: number) => toHex(address, 6);

const toHex = (value: number, digits: number) =>
  value.toString(16).toUpperCase().padStart(digits, "0");
