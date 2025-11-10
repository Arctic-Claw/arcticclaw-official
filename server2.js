// ---------- Internal LOA ----------
app.post("/internal/loa", async (req, res) => {
  if (req.headers["x-sync-token"] !== SYNC_TOKEN)
    return res.status(401).send("Unauthorized");

  const { tag, username, start, end, length, reason } = req.body || {};
  if (!tag || !username || !start || !end || !reason)
    return res.status(400).send("Missing LOA fields");

  try {
    const auth = new google.auth.GoogleAuth({
      credentials: {
        client_email: SA_EMAIL,
        private_key: SA_PRIVATE_KEY.replace(/\\n/g, "\n"),
      },
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
    const sheets = google.sheets({ version: "v4", auth });

    // read formatted area
    const read = await sheets.spreadsheets.values.get({
      spreadsheetId: "1Lc_f7K0mWee04oDWOzLIh7L1c8YMNnnMKMvEdICwMQQ",
      range: "LOA!E8:J56",
    });

    const rows = read.data.values || [];
    // find first empty row within template
    let targetRow = 8;
    for (let i = 0; i < 40; i++) {
      const row = rows[i];
      if (!row || row.every(c => !c.trim())) {
        targetRow = 8 + i;
        break;
      }
      targetRow = 8 + rows.length;
    }

    const values = [[tag, username, start, end, `${length} days`, reason]];
    console.log("🪶 Writing LOA entry to row:", targetRow);

    // update instead of append to preserve formatting
    await sheets.spreadsheets.values.update({
      spreadsheetId: "1Lc_f7K0mWee04oDWOzLIh7L1c8YMNnnMKMvEdICwMQQ",
      range: `LOA!E${targetRow}:J${targetRow}`,
      valueInputOption: "USER_ENTERED",
      requestBody: { values },
    });

    res.json({ ok: true, row: targetRow });
  } catch (err) {
    console.error("❌ LOA write error:", err);
    res.status(500).send("Failed to log LOA.");
  }
});