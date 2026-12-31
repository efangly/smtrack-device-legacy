package http

import (
	"github.com/gofiber/fiber/v3"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
	"github.com/efangly/smtrack-legacy-backend/internal/core/services"
)

type handlers struct {
	devices *services.DeviceService
	logs    *services.TempLogService
	graph   *services.GraphService
	mobile  *services.MobileService
	archive *services.ArchiveService
}

// send answers with the mapped value, or the error.
func send[A, B any](c fiber.Ctx, value A, err error, convert func(A) B) error {
	if err != nil {
		return err
	}
	return ok(c, convert(value))
}

func list[A, B any](c fiber.Ctx, values []A, err error, convert func(A) B) error {
	if err != nil {
		return err
	}
	return ok(c, each(values, convert))
}

func (h handlers) createDevice(c fiber.Ctx) error {
	values, err := body(c)
	if err != nil {
		return err
	}
	in, err := deviceInput(values, false)
	if err != nil {
		return err
	}
	d, err := h.devices.Create(c.Context(), in)
	if err != nil {
		return err
	}
	return created(c, savedDevice(d))
}

func (h handlers) listDevices(c fiber.Ctx) error {
	page := domain.ParsePage(query(c, "page"), query(c, "perpage"), 10)
	result, err := h.devices.List(c.Context(), actor(c), query(c, "filter"), query(c, "ward"), page)
	return send(c, result, err, devicePage)
}

func (h handlers) getDevice(c fiber.Ctx) error {
	d, err := h.devices.Get(c.Context(), param(c, "id"), actor(c))
	return send(c, d, err, deviceWithLog)
}

func (h handlers) deviceToken(c fiber.Ctx) error {
	d, err := h.devices.Token(c.Context(), param(c, "id"), actor(c))
	return send(c, d, err, func(d domain.Device) deviceTokenDTO { return deviceTokenDTO{d.SN, d.Token} })
}

func (h handlers) deviceNames(c fiber.Ctx) error {
	d, err := h.devices.Names(c.Context(), actor(c))
	return list(c, d, err, deviceName)
}

func (h handlers) updateDevice(c fiber.Ctx) error {
	values, err := body(c)
	if err != nil {
		return err
	}
	patch, err := deviceInput(values, true)
	if err != nil {
		return err
	}
	d, err := h.devices.Update(c.Context(), param(c, "id"), patch)
	return send(c, d, err, savedDevice)
}

func (h handlers) deleteDevice(c fiber.Ctx) error {
	if err := h.devices.Delete(c.Context(), param(c, "id")); err != nil {
		return err
	}
	return ok(c, "Device deleted successfully")
}

func (h handlers) createLog(alert bool) fiber.Handler {
	return func(c fiber.Ctx) error {
		values, err := body(c)
		if err != nil {
			return err
		}
		report, err := logReport(values)
		if err != nil {
			return err
		}
		log, err := h.logs.Create(c.Context(), report, deviceIdentity(c), alert)
		if err != nil {
			return err
		}
		return created(c, at(log))
	}
}

func (h handlers) alerts(c fiber.Ctx) error {
	page := domain.ParsePage(query(c, "page"), query(c, "perpage"), 10)
	n, err := h.logs.Alerted(c.Context(), actor(c), page)
	return list(c, n, err, alert)
}

func (h handlers) history(c fiber.Ctx) error {
	n, err := h.logs.History(c.Context(), actor(c), query(c, "filter"))
	return list(c, n, err, notification)
}

func (h handlers) dashboard(c fiber.Ctx) error {
	n, err := h.logs.Dashboard(c.Context(), actor(c), query(c, "ward"))
	return send(c, n, err, func(n domain.DashboardCount) fiber.Map {
		return fiber.Map{"temp": n.Temp, "door": n.Door, "plug": n.Plug}
	})
}

func (h handlers) deviceLogs(c fiber.Ctx) error {
	logs, err := h.logs.OfDevice(c.Context(), param(c, "id"), actor(c))
	return list(c, logs, err, at)
}

func (h handlers) updateLog(c fiber.Ctx) error {
	values, err := body(c)
	if err != nil {
		return err
	}
	edit, err := logEdit(values)
	if err != nil {
		return err
	}
	log, err := h.logs.Update(c.Context(), param(c, "id"), edit)
	return send(c, log, err, at)
}

func (h handlers) deleteLog(c fiber.Ctx) error {
	log, err := h.logs.Delete(c.Context(), param(c, "id"))
	return send(c, log, err, at)
}

func (h handlers) points(c fiber.Ctx) error {
	sn, filter, err := graphQuery(c)
	if err != nil {
		return err
	}
	points, err := h.graph.Points(c.Context(), actor(c), sn, filter)
	return list(c, points, err, point)
}

func (h handlers) dailyReport(c fiber.Ctx) error {
	date := param(c, "date")
	if err := dayParam(date); err != nil {
		return err
	}
	rows, err := h.graph.Daily(c.Context(), actor(c), date)
	return list(c, rows, err, daily)
}

func (h handlers) latest(c fiber.Ctx) error {
	n, err := h.mobile.Latest(c.Context(), actor(c), query(c, "device"))
	return list(c, n, err, notification)
}

func (h handlers) allNotifications(c fiber.Ctx) error {
	page := domain.ParsePage(query(c, "page"), query(c, "perpage"), services.MobileAlertLimit)
	result, err := h.mobile.All(c.Context(), actor(c), query(c, "device"), page)
	return send(c, result, err, func(p services.NotificationPage) fiber.Map {
		return fiber.Map{"total": p.Total, "notifications": each(p.Notifications, notification)}
	})
}

func (h handlers) ward(c fiber.Ctx) error {
	d, err := h.mobile.Ward(c.Context(), actor(c), param(c, "ward"))
	return list(c, d, err, wardDevice)
}

func (h handlers) months(c fiber.Ctx) error {
	m, err := h.archive.Months(c.Context())
	return list(c, m, err, archivedMonth)
}

func (h handlers) exportMonth(c fiber.Ctx) error {
	m, err := h.archive.Export(c.Context(), param(c, "month"))
	if err != nil {
		return err
	}
	return created(c, archiveMetaDTO{
		Month: m.Month, RowCount: m.RowCount, SHA256: m.SHA256,
		ExportedAt: jsonAt(m.ExportedAt), Columns: m.Columns,
	})
}

func (h handlers) restoreMonth(c fiber.Ctx) error {
	r, err := h.archive.Restore(c.Context(), param(c, "month"))
	if err != nil {
		return err
	}
	return created(c, restoreDTO(r))
}

func (h handlers) removeMonth(c fiber.Ctx) error {
	month, rows, err := h.archive.Remove(c.Context(), param(c, "month"))
	if err != nil {
		return err
	}
	return ok(c, fiber.Map{"month": month, "removedRows": rows})
}
