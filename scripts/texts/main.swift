// Colisée Texts: hands the mail watcher (scripts/mail-watch.py) the carriers' texts among your messages, and nothing
// else. macOS keeps the messages behind Full Disk Access, which would open all your files to every Python script if
// Python had it, so this small app has it instead, and gives only texts about a parcel sent under one of the names below
// in the last two weeks. It opens the messages read-only, opens no link and sends nothing.
//
// The watcher starts it (launchctl kickstart, so macOS counts the permission as this app's own, not Python's), reads
// ~/Library/Caches/colisee-mail/texts.json, which only you can read, and deletes it.
// Build and install: npm run texts.
import Foundation
import SQLite3

/// The names carriers write under, as api/_lib/texts.ts reads them (38238 is UPS's number).
let carriers = [
  "MRELAY", "Pickup", "VintedGo", "DECATHLON", "Colissimo", "Chronopost", "GLSFrance", "DPD France", "FedEx", "38238",
]
let days = 14.0

struct Text: Encodable {
  let id: String
  let from: String
  let date: String
  let text: String
}

struct Answer: Encodable {
  var texts: [Text] = []
  var problem: String?
}

/// The words of a message kept only in its styled form: after "NSString", five bytes, the length, then the words.
func words(in styled: Data) -> String? {
  guard let name = styled.range(of: Data("NSString".utf8)) else { return nil }
  var rest = styled[name.upperBound...].dropFirst(5)
  guard let first = rest.popFirst() else { return nil }
  var length = Int(first)
  if first == 0x81 {
    guard let low = rest.popFirst(), let high = rest.popFirst() else { return nil }
    length = Int(low) | Int(high) << 8
  }

  return String(data: rest.prefix(length), encoding: .utf8)
}

func carriersTexts() -> Answer {
  var answer = Answer()
  let home = FileManager.default.homeDirectoryForCurrentUser
  var store: OpaquePointer?
  defer { sqlite3_close(store) }
  let messages = home.appendingPathComponent("Library/Messages/chat.db").path
  let names = carriers.map { _ in "?" }.joined(separator: ", ")
  let query = """
    SELECT message.guid, handle.id, message.date, message.text, message.attributedBody
    FROM message JOIN handle ON handle.ROWID = message.handle_id
    WHERE message.is_from_me = 0 AND message.service IN ('SMS', 'RCS')
      AND handle.id IN (\(names)) AND message.date > ?
    ORDER BY message.date
    """
  var rows: OpaquePointer?
  defer { sqlite3_finalize(rows) }
  guard sqlite3_open_v2(messages, &store, SQLITE_OPEN_READONLY, nil) == SQLITE_OK,
    sqlite3_prepare_v2(store, query, -1, &rows, nil) == SQLITE_OK
  else {
    let isRefused = open(messages, O_RDONLY) < 0 && (errno == EPERM || errno == EACCES)
    answer.problem =
      isRefused
      ? "Colisée Texts may not read Messages: turn it on in System Settings, Privacy & Security, Full Disk Access"
      : "Colisée Texts cannot read Messages: \(String(cString: sqlite3_errmsg(store)))"
    return answer
  }
  let copied = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
  for (index, name) in carriers.enumerated() { sqlite3_bind_text(rows, Int32(index + 1), name, -1, copied) }
  let since = Date().addingTimeInterval(-days * 86_400).timeIntervalSinceReferenceDate
  sqlite3_bind_int64(rows, Int32(carriers.count + 1), Int64(since * 1_000_000_000))

  let clock = ISO8601DateFormatter()
  while sqlite3_step(rows) == SQLITE_ROW {
    guard let id = sqlite3_column_text(rows, 0), let from = sqlite3_column_text(rows, 1) else { continue }
    let plain = sqlite3_column_text(rows, 3).map { String(cString: $0) }
    let styled = sqlite3_column_blob(rows, 4).map { Data(bytes: $0, count: Int(sqlite3_column_bytes(rows, 4))) }
    guard let said = plain ?? styled.flatMap(words),
      said.range(of: "colis|livraison", options: [.regularExpression, .caseInsensitive]) != nil
    else { continue }
    let at = Date(timeIntervalSinceReferenceDate: Double(sqlite3_column_int64(rows, 2)) / 1_000_000_000)
    answer.texts.append(
      Text(id: String(cString: id), from: String(cString: from), date: clock.string(from: at), text: said))
  }

  return answer
}

// Only you may read what it writes.
umask(0o077)
let folder = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Caches/colisee-mail")
try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
let file = folder.appendingPathComponent("texts.json")
let draft = folder.appendingPathComponent("texts.json.new")
try JSONEncoder().encode(carriersTexts()).write(to: draft)
_ = rename(draft.path, file.path)
