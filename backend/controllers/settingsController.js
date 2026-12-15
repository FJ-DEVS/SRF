const Settings = require('../models/Settings');
const { getIO } = require('../socket');
const {
  KINDS,
  RESTRICTED_ROLES,
  isValidTimeZone,
  describeRestriction
} = require('../utils/orderRestriction');

// Two windows work the same way — one closes ordering, one closes shade card
// orders — each under its own Settings field (see utils/orderRestriction.js).
// The handlers below are made for one kind at a time.

// GET /api/settings/<kind>-restriction — admin: the full setting
const getRestriction = (kind) => async (req, res) => {
  try {
    const settings = await Settings.getSingleton();
    res.json({ success: true, data: describeRestriction(settings[KINDS[kind].field], new Date(), kind) });
  } catch (error) {
    console.error(`Get ${kind} restriction error:`, error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

// PUT /api/settings/<kind>-restriction — admin: set, change or switch off
const updateRestriction = (kind) => async (req, res) => {
  try {
    const { field } = KINDS[kind];
    const { enabled, from, to, note, timeZone } = req.body;
    const settings = await Settings.getSingleton();
    const current = settings[field]?.toObject?.() || {};

    const next = {
      enabled: Boolean(enabled),
      from: from ? new Date(from) : null,
      to: to ? new Date(to) : null,
      note: typeof note === 'string' ? note.trim() : '',
      timeZone: timeZone && isValidTimeZone(timeZone) ? timeZone : current.timeZone || 'Asia/Kolkata'
    };

    if (next.note.length > 300) {
      return res.status(400).json({ success: false, message: 'The note can be at most 300 characters' });
    }

    if (next.enabled) {
      if (!next.from || !next.to || isNaN(next.from) || isNaN(next.to)) {
        return res.status(400).json({ success: false, message: 'Pick both a start and an end time' });
      }
      if (next.to <= next.from) {
        return res.status(400).json({ success: false, message: 'The end time must be after the start time' });
      }
      if (next.to <= new Date()) {
        return res.status(400).json({ success: false, message: 'The end time is already in the past' });
      }
    } else {
      // Switched off — keep nothing half-set around
      if (next.from && isNaN(next.from)) next.from = null;
      if (next.to && isNaN(next.to)) next.to = null;
    }

    settings[field] = next;
    await settings.save();

    const data = describeRestriction(settings[field], new Date(), kind);
    try {
      getIO().emit(kind === 'order' ? 'order_restriction_updated' : 'shade_card_restriction_updated', data);
    } catch (e) {
      // Socket not ready — the apps still get the answer when they ask
    }

    res.json({ success: true, message: 'Restriction saved', data });
  } catch (error) {
    console.error(`Update ${kind} restriction error:`, error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

// GET /api/settings/<kind>-restriction/status — apps: may this user order now?
// Salesmen and customers get the live window; the admin is never restricted.
const getRestrictionStatus = (kind) => async (req, res) => {
  try {
    const settings = await Settings.getSingleton();
    const data = describeRestriction(settings[KINDS[kind].field], new Date(), kind);
    const applies = RESTRICTED_ROLES.includes(req.user.role);
    res.json({
      success: true,
      data: {
        restricted: applies && data.active,
        from: data.from,
        to: data.to,
        message: applies && data.active ? data.message : ''
      }
    });
  } catch (error) {
    console.error(`Get ${kind} restriction status error:`, error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

exports.getOrderRestriction = getRestriction('order');
exports.updateOrderRestriction = updateRestriction('order');
exports.getOrderRestrictionStatus = getRestrictionStatus('order');

exports.getShadeCardRestriction = getRestriction('shadeCard');
exports.updateShadeCardRestriction = updateRestriction('shadeCard');
exports.getShadeCardRestrictionStatus = getRestrictionStatus('shadeCard');
