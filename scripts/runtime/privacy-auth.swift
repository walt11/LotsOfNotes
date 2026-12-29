import Foundation
import LocalAuthentication

let reasons = [
    "unlockApp": "Unlock LotsOfNotes on this Mac.",
    "enableApp": "Require device authentication to open LotsOfNotes on this Mac.",
    "disableApp": "Turn off the LotsOfNotes app lock on this Mac.",
    "protect": "Protect this notebook in LotsOfNotes on this Mac.",
    "unprotect": "Remove this notebook’s local lock in LotsOfNotes.",
    "unlockNotebook": "Unlock this notebook in LotsOfNotes on this Mac.",
    "protectNote": "Protect this note in LotsOfNotes on this Mac.",
    "unprotectNote": "Remove this note’s local lock in LotsOfNotes.",
    "unlockNote": "Unlock this note in LotsOfNotes on this Mac.",
    "reviewLocks": "Show the names of locally protected notes and notebooks in LotsOfNotes.",
    "recover": "Reset unreadable LotsOfNotes privacy settings on this Mac."
]
let action = CommandLine.arguments.dropFirst().first ?? ""
let context = LAContext()
var error: NSError?
guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
    if action == "--check", let error = error {
        FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
    }
    exit(2)
}
if action == "--check" { exit(0) }
guard let reason = reasons[action] else { exit(3) }
context.localizedCancelTitle = "Cancel"
context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { authorized, _ in
    exit(authorized ? 0 : 1)
}
dispatchMain()
