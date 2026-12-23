# Agentenzugriff

Agenten steuern die Mitgliederverwaltung über MCP. Sie nutzen dieselbe Logik wie die
Weboberfläche (`server/store.mjs`).

```text
Agent → Cloudflare Access (nur berechtigte Person) → Cloudflare-MCP-Portal
      → Tunnel → NAS-Sammelportal → http://mitglieder-origin:3000/mcp
```

- `/mcp` akzeptiert nur `AGENT_TOKEN` und keine Browser. Das App-Passwort gilt dort nicht,
  das Agenten-Token gilt nicht in der App.
- `AGENT_TOKEN` steht in `.env` und als Upstream-Secret im Sammelportal, nie in Git.
- Das Sammelportal lässt nur eingetragene Werkzeuge durch und entfernt die
  Server-Anweisungen. Die Regeln stehen deshalb auch in `get_overview`.

## Werkzeuge

| Bereich | Werkzeuge |
|---|---|
| Lesen | `get_overview`, `search_members`, `get_member`, `list_contribution_types`, `get_club_settings`, `list_contribution_runs`, `get_contribution_run`, `list_changes`, `get_change` |
| Mitglieder | `create_member`, `update_member`, `update_members`, `end_membership`, `resume_membership`, `delete_member`, `restore_member`, `purge_member` |
| Beiträge, Verein | `save_contribution_type`, `delete_contribution_type`, `update_club_settings` |
| Beitragsläufe | `create_contribution_run`, `set_payment_status` |
| Auswertungen | `get_statistics`, `get_anniversaries`, `record_honor` |
| Briefe | `list_letter_templates`, `save_letter_template`, `delete_letter_template`, `list_letters`, `create_letters`, `delete_letters` |
| Rückgängig | `undo_change` |

## Regeln

- Jeder Aufruf ist eine Transaktion und ein Protokolleintrag mit `changeId`.
- `undo_change` stellt den vorherigen Stand her. Wurde der Datensatz danach geändert,
  meldet es einen Konflikt und ändert nichts.
- `purge_member` ist nicht umkehrbar: nur für bereits gelöschte Mitglieder, mit Vorschau und
  Bestätigungscode. Es entfernt auch die Protokollinhalte. Ältere Sicherungen bleiben.
- Suchergebnisse enthalten keine Bankverbindung, `get_member` schon.
- Neue Werkzeuge müssen auch in die Freigabeliste des Sammelportals.
- `create_contribution_run` zeigt zuerst eine Vorschau und legt den Lauf erst mit
  Bestätigungscode an. Die Datenbank lässt je Mitglied und Beitragsjahr nur einen Beitrag zu.
- Neue Mitglieder bekommen ihre Mitgliedsnummer ohne führende Nullen als Mandatsreferenz. Wird eine
  schon eingezogene Referenz geändert, meldet die nächste SEPA-Datei das der Bank. Bestehende Referenzen gehören
  zum unterschriebenen Mandat und bleiben.
- `create_letters` verschickt nichts. Gedruckt wird in der Weboberfläche.
- Die SEPA-Datei gibt es nur in der Weboberfläche. Nach dem ersten Abruf lässt sich der Lauf
  erst rückgängig machen, wenn auch dieser Protokolleintrag zurückgenommen wurde.
