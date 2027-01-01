import BleBadge from "./BleBadge";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../services/api";
import { apiErrorMessage } from "../utils/apiError";
import { toast } from "../utils/feedback";
import ModalDialog from "./ModalDialog";

const BUSY_MISSION = ["PENDING_ACCEPTANCE", "ACCEPTED", "ON_MY_WAY", "ACTIVE", "NEEDS_HELP"];

interface TeamOption {
  id: string;
  name: string;
  /** Lý do chưa giao được; rỗng nghĩa là đội sẵn sàng. */
  blocked: string;
  /** Đội đang tạm ngừng hỗ trợ: vẫn giao được khi thật cần. */
  offDuty: boolean;
}

function toOptions(teams: any[], resources: any[], missions: any[]): TeamOption[] {
  const busy = new Set(missions.filter((m) => BUSY_MISSION.includes(m.status)).map((m) => m.rescuer));
  return teams
    .map((team) => {
      const resource = resources.find((item) => item.rescuer === team.id);
      const profile = team.rescuer_profile || {};
      const name = profile.unit_name || team.full_name || team.username;
      return {
        id: team.id,
        name: profile.specialty_display ? `${name} · ${profile.specialty_display}` : name,
        offDuty: profile.is_on_duty === false,
        blocked: busy.has(team.id)
          ? "đang có nhiệm vụ"
          : !team.is_active
            ? "tài khoản bị khóa"
            : !resource?.confirmed_at
              ? "chưa xác nhận nguồn lực"
              : !resource.is_available
                ? "đang nghỉ"
                : "",
      };
    })
    .sort((a, b) => Number(Boolean(a.blocked)) - Number(Boolean(b.blocked)) || Number(a.offDuty) - Number(b.offDuty));
}

interface AssignTeamDialogProps {
  sos: any;
  onClose: () => void;
  onAssigned: () => void;
  /** Lựa chọn khác ngoài giao đội, ví dụ đưa SOS vào vùng. */
  children?: ReactNode;
}

/** Giao một đội cho một SOS, dùng cho cả SOS đơn lẻ và SOS nằm trong vùng. */
export default function AssignTeamDialog({ sos, onClose, onAssigned, children }: AssignTeamDialogProps) {
  const [teams, setTeams] = useState<TeamOption[] | null>(null);
  const [teamId, setTeamId] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([api.rescuers.getAll(), api.resources.getAll(), api.missions.getAll({ active: true })])
      .then(([teamRes, resourceRes, missionRes]) => {
        if (!active) return;
        setTeams(toOptions(teamRes.data.results || teamRes.data || [], resourceRes.data.results || [], missionRes.data.results || []));
      })
      .catch((err) => {
        if (active) setError(`Không tải được danh sách đội. ${apiErrorMessage(err)}`);
      });
    return () => {
      active = false;
    };
  }, []);

  const submit = async () => {
    setSubmitting(true);
    setError("");
    try {
      await api.missions.create({
        rescuer: teamId,
        sos_ids: [sos.id],
        role: sos.zone ? "Cứu hộ theo SOS trong vùng" : "Cứu hộ ca SOS đơn lẻ",
        ...(sos.zone ? { zone: sos.zone } : {}),
      });
      toast.success("Đã gửi lời mời hỗ trợ. Đang chờ đội xác nhận nhận nhiệm vụ.");
      onAssigned();
    } catch (err) {
      setError(apiErrorMessage(err));
      setSubmitting(false);
    }
  };

  const ready = teams?.filter((team) => !team.blocked && !team.offDuty).length ?? 0;

  return (
    <ModalDialog labelledBy="assign-team-title" onClose={onClose}>
      <form
        className="space-y-4 p-5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div>
          <h2 id="assign-team-title" className="text-base font-bold">Gửi thông báo hỗ trợ</h2>
          <p className="mt-1 text-sm text-slate-600">
            <BleBadge sos={sos} />{sos.contact_name || sos.citizen_name || "Người dân ẩn danh"} · {sos.people_count || 1} người
            {sos.zone && ` · ${sos.zone_name || "Trong vùng cứu hộ"}`}
          </p>
          {sos.address && <p className="text-sm text-slate-600">{sos.address}</p>}
        </div>

        {sos.verification_status !== "VERIFIED" && (
          <p className="rounded-btn border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            SOS này chưa được xác minh. Vẫn có thể gửi thông báo hỗ trợ đi kiểm tra thực địa.
          </p>
        )}

        <label className="block text-sm font-medium">
          Đội cứu hộ
          <select
            required
            value={teamId}
            disabled={!teams || submitting}
            onChange={(event) => setTeamId(event.target.value)}
            className="input-field mt-1.5 w-full"
          >
            <option value="">{teams ? `Chọn đội (${ready} đội sẵn sàng)` : error ? "Chưa có danh sách đội" : "Đang tải danh sách đội…"}</option>
            {teams?.map((team) => (
              <option key={team.id} value={team.id} disabled={Boolean(team.blocked)}>
                {team.name}{team.blocked ? ` (${team.blocked})` : team.offDuty ? " (tạm ngừng hỗ trợ)" : ""}
              </option>
            ))}
          </select>
        </label>

        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}

        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Hủy</button>
          <button type="submit" className="btn-primary" disabled={!teamId || submitting}>
            {submitting ? "Đang gửi…" : "Gửi lời mời hỗ trợ"}
          </button>
        </div>
        {children && <div className="border-t border-slate-100 pt-3">{children}</div>}
      </form>
    </ModalDialog>
  );
}
