// A labelled slider with a textbox beside it for exact values.
export function createNumberRow(
  label: string,
  min: number,
  max: number,
  initial: number,
  unit: string,
  onChange: () => void = () => {},
) {
  const element = document.createElement("div");
  element.className = "slider-row number-row";
  const text = document.createElement("span");
  text.textContent = label;
  const slider = document.createElement("input");
  slider.type = "range";
  slider.min = String(min);
  slider.max = String(max);
  slider.setAttribute("aria-label", `${label} slider`);
  const box = document.createElement("input");
  box.type = "text";
  box.inputMode = "numeric";
  box.className = "size-box";
  box.setAttribute("aria-label", label);
  const after = document.createElement("small");
  after.textContent = unit;

  let value = initial;
  const clamp = (n: number) => Math.min(max, Math.max(min, Math.round(n)));
  const set = (next: number, typing = false) => {
    value = clamp(next);
    slider.value = String(value);
    if (!typing) box.value = String(value);
    onChange();
  };
  slider.addEventListener("input", () => set(slider.valueAsNumber));
  box.addEventListener("input", () => {
    box.value = box.value.replace(/\D/g, "");
    const typed = Number(box.value);
    if (typed >= min && typed <= max) set(typed, true);
  });
  box.addEventListener("change", () => set(box.value === "" ? value : Number(box.value)));
  slider.value = box.value = String(initial);

  element.append(text, slider, box, after);
  return { element, value: () => value, set: (next: number) => set(next) };
}
