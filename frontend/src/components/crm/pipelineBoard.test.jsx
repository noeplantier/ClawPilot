// The sales pipeline board: columns per stage, a move by drag and drop or by the menu, sent to onMove.
import { act } from "react";
import { createRoot } from "react-dom/client";
import PipelineBoard from "@/components/crm/PipelineBoard";

global.IS_REACT_ACT_ENVIRONMENT = true;
let container;
let root;
beforeEach(() => { container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });
const byId = (id) => container.querySelector(`[data-testid="${id}"]`);

const LEADS = [
  { id: "l1", full_name: "Ana", company: "Boulangerie Ana", city: "Lyon", stage: "new", email: "ana@b.example", phone: null, website: null, fit_score: 72 },
  { id: "l2", full_name: "Bo", company: null, city: null, stage: "proposal", email: null, phone: null, website: "https://bo.example", fit_score: null },
];

test("one column per stage with its count, cards with what is known and the next step", async () => {
  await act(async () => { root.render(<PipelineBoard leads={LEADS} onMove={() => {}} onOpen={() => {}} />); });
  expect(container.querySelectorAll('[data-testid^="pipeline-col-"]')).toHaveLength(8);
  expect(byId("pipeline-count-new").textContent).toBe("1");
  expect(byId("pipeline-count-won").textContent).toBe("0");
  expect(byId("pipeline-card-l1").textContent).toContain("Boulangerie Ana");
  expect(byId("pipeline-card-l1").textContent).toContain("→ Qualifier ce prospect");
  expect(byId("pipeline-score-l2").textContent).toBe("non noté");
  expect(byId("pipeline-card-l2").textContent).toContain("Bo"); // no company: the name
});

test("a card dropped on another column, or moved with its menu, is sent to onMove once", async () => {
  const onMove = jest.fn();
  await act(async () => { root.render(<PipelineBoard leads={LEADS} onMove={onMove} onOpen={() => {}} />); });
  const data = { value: "", setData(_t, v) { this.value = v; }, getData() { return this.value; } };
  const fire = (el, type) => { const e = new Event(type, { bubbles: true, cancelable: true }); e.dataTransfer = data; el.dispatchEvent(e); };
  await act(async () => { fire(byId("pipeline-card-l1"), "dragstart"); fire(byId("pipeline-col-meeting"), "dragover"); fire(byId("pipeline-col-meeting"), "drop"); });
  expect(onMove).toHaveBeenCalledWith("l1", "meeting");
  await act(async () => { fire(byId("pipeline-card-l1"), "dragstart"); fire(byId("pipeline-col-new"), "drop"); });
  expect(onMove).toHaveBeenCalledTimes(1); // dropped where it already was: nothing to save
  const select = byId("pipeline-move-l2");
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value").set;
  await act(async () => { setter.call(select, "won"); select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(onMove).toHaveBeenLastCalledWith("l2", "won");
});
