"use client";

import { useState } from "react";
import { CheckCircle2, Clock, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import ModalFame from "@/components/modals/ModalFame";
import { Field, inputCls } from "@/components/forms/FormField";
import { useCheckers } from "@/features/stock-taking/hooks/use-stock-taking";
import { CheckerSelect } from "@/features/stock-taking/components/StockTakePickers";
import { useHandheldPickers, useReassignHandheldStation, useSendToHandheld, useStationState } from "../hooks/use-handheld";
import type { HandheldPicker, SendTarget, StationState } from "../types/handheld.types";

/** The branch's station state, in the words the store sees (user decision 2026-10-28). */
export function StationStateLine({ state, branchName }: { state?: StationState; branchName: string }) {
  if (!state) return <p className="text-sm text-slate-400">Checking the handheld station…</p>;
  if (state.docked.length) {
    return (
      <p className="flex items-center gap-2 text-sm text-emerald-700">
        <CheckCircle2 className="size-4 shrink-0" />
        Handheld docked at {state.docked.map((s) => `${s.name} (${s.dockedDevice?.name})`).join(", ")}
      </p>
    );
  }
  if (state.online) {
    return (
      <p className="flex items-center gap-2 text-sm text-amber-700">
        <Clock className="size-4 shrink-0" />
        Station online, no handheld docked: the job will go to the next handheld docked.
      </p>
    );
  }
  return (
    <p className="flex items-center gap-2 text-sm text-red-600">
      <WifiOff className="size-4 shrink-0" />
      No handheld station online at {branchName}.
    </p>
  );
}

/**
 * Who picks the job: store staff first, the rest of the branch behind "Show all staff" (user decision 2026-11-30;
 * legacy pickers were nearly all Stores Staff, now and then a supervisor, an auditor or accounts). With no store
 * staff recognised, everyone is listed.
 */
function PickerSelect({ pickers = [], value, onChange }: { pickers?: HandheldPicker[]; value: string; onChange: (id: string) => void }) {
  const store = pickers.some((p) => p.storeStaff);
  const others = pickers.some((p) => !p.storeStaff);
  const [showAll, setShowAll] = useState(false);
  const all = showAll || !store;
  const shown = pickers.filter((p) => all || p.storeStaff || p.id === value);
  return (
    <div className="grid gap-1.5">
      <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose who picks it</option>
        {shown.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
            {p.code ? ` (${p.code})` : ""}
            {all && !p.storeStaff && p.designation ? `, ${p.designation}` : ""}
          </option>
        ))}
      </select>
      {store && others && (
        <label className="flex items-center gap-2 text-xs text-slate-500">
          <input type="checkbox" className="size-3.5" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
          Show all staff at the branch, not only store staff
        </label>
      )}
    </div>
  );
}

/** "Any station" in the station list: the next handheld docked at any station of the branch. */
export const ANY_STATION = "ANY";

/** The branch's stations to send a job to (user decision 2026-11-30): online or not, and the handheld docked at each. */
export function StationSelect({ state, value, onChange }: { state?: StationState; value: string; onChange: (v: string) => void }) {
  const branchName = state?.branch?.name ?? "the branch";
  return (
    <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)} disabled={!state}>
      <option value="">Choose the station</option>
      {(state?.stations ?? []).map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}: {s.online ? (s.dockedDevice ? `online, ${s.dockedDevice.name} docked` : "online") : "offline"}
        </option>
      ))}
      <option value={ANY_STATION}>Any station of {branchName}</option>
    </select>
  );
}

/** What happens to a job sent to the chosen station, in the words the store sees. */
export function ChosenStationLine({ state, stationId, branchName }: { state?: StationState; stationId: string; branchName: string }) {
  const station = state?.stations.find((s) => s.id === stationId);
  if (!station) return <StationStateLine state={state} branchName={branchName} />;
  if (station.online && station.dockedDevice) {
    return (
      <p className="flex items-center gap-2 text-sm text-emerald-700">
        <CheckCircle2 className="size-4 shrink-0" />
        Handheld {station.dockedDevice.name} docked at {station.name}
      </p>
    );
  }
  if (station.online) {
    return (
      <p className="flex items-center gap-2 text-sm text-amber-700">
        <Clock className="size-4 shrink-0" />
        {station.name} is online, no handheld docked: the job goes to the next handheld docked there.
      </p>
    );
  }
  return (
    <p className="flex items-center gap-2 text-sm text-red-600">
      <WifiOff className="size-4 shrink-0" />
      {station.name} is offline: the job waits until it is back. You can change the station while it waits.
    </p>
  );
}

/**
 * Send a picking list, CPO, MIT or count sheet to the handheld: choose who works it (an employee
 * picks; a count sheet's checker is a user) and the station whose handheld takes it, and see whether
 * that station can take it now. A branch with one station has it chosen already.
 */
export function SendToHandheldDialog({ target, onClose }: { target: SendTarget; onClose: () => void }) {
  const sheet = target.type === "COUNT_SHEET";
  const { data: state } = useStationState(target.branchId);
  const { data: pickers } = useHandheldPickers(target.branchId, !sheet);
  const { data: checkers } = useCheckers(sheet ? target.branchId : "");
  const send = useSendToHandheld();
  const [who, setWho] = useState(sheet ? (target.checkerId ?? "") : "");
  const [picked, setPicked] = useState<string | null>(null);
  const station = picked ?? (state?.stations.length === 1 ? state.stations[0].id : "");
  const branchName = state?.branch?.name ?? "this branch";
  const blocked = !!state && !state.online;

  return (
    <ModalFame isOpen onClose={onClose} title={`Send ${target.label} to the handheld`}>
      <div className="grid gap-4">
        <Field label={sheet ? "Checker" : "Picker"} required>
          {sheet ? (
            <CheckerSelect checkers={checkers} value={who} onChange={setWho} placeholder="Choose the checker" />
          ) : (
            <PickerSelect pickers={pickers} value={who} onChange={setWho} />
          )}
        </Field>
        <Field label="Station" required>
          <StationSelect state={state} value={station} onChange={setPicked} />
        </Field>
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
          <ChosenStationLine state={state} stationId={station} branchName={branchName} />
          {!blocked && (
            <p className="mt-1 text-sm text-slate-500">
              Nothing to do on the PC: the job goes to the handheld when it is docked, and the result comes back to this page.
            </p>
          )}
          {blocked && <p className="mt-1 text-sm text-slate-500">Ask IT to start the handheld station on a store PC of {branchName}.</p>}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button
            disabled={!who || !station || blocked || !state || send.isPending}
            title={blocked ? `No handheld station online at ${branchName}` : undefined}
            onClick={() =>
              send.mutate(
                {
                  type: target.type,
                  sourceId: target.sourceId,
                  ...(sheet ? { checkerId: who } : { pickerId: who }),
                  ...(station !== ANY_STATION && { stationId: station }),
                },
                { onSuccess: onClose },
              )
            }
          >
            {send.isPending ? "Sending…" : "Send to handheld"}
          </Button>
        </div>
      </div>
    </ModalFame>
  );
}

/**
 * Send a waiting job to another station of its branch (user decision 2026-11-30): a store PC that is off or broken,
 * or the wrong store chosen. Only while it waits: a job on a handheld is cancelled and sent again instead.
 */
export function ReassignStationDialog({
  job,
  onClose,
}: {
  job: { id: string; documentNumber: string; branchId: string; targetStation: { id: string; name: string } | null };
  onClose: () => void;
}) {
  const { data: state } = useStationState(job.branchId);
  const reassign = useReassignHandheldStation();
  const current = job.targetStation?.id ?? ANY_STATION;
  const [station, setStation] = useState(current);
  const branchName = state?.branch?.name ?? "this branch";
  return (
    <ModalFame isOpen onClose={onClose} title={`Change the station of job ${job.documentNumber}`}>
      <div className="grid gap-4">
        <p className="text-sm text-slate-600">
          Now waiting for {job.targetStation ? `station ${job.targetStation.name}` : `any station of ${branchName}`}. Only a handheld docked at the
          station you choose takes it.
        </p>
        <Field label="Station" required>
          <StationSelect state={state} value={station} onChange={setStation} />
        </Field>
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
          <ChosenStationLine state={state} stationId={station} branchName={branchName} />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button
            disabled={!station || station === current || reassign.isPending}
            onClick={() => reassign.mutate({ id: job.id, stationId: station === ANY_STATION ? null : station }, { onSuccess: onClose })}
          >
            {reassign.isPending ? "Changing…" : "Change station"}
          </Button>
        </div>
      </div>
    </ModalFame>
  );
}
