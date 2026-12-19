export function parseCsvLine(line) {
  // Bug: naive split breaks on quoted commas like `"Smith, Jane",42`
  return line.split(',').map((cell) => cell.trim());
}
