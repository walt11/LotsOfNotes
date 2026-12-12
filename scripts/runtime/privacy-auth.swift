import Foundation
import LocalAuthentication

let reasons = [
    "unlockApp": "Unlock Lots of Notes on this Mac.",
    "enableApp": "Require device authentication to open Lots of Notes on this Mac.",
    "disableApp": "Turn off the Lots of Notes app lock on this Mac.",
    "protect": "Protect this notebook in Lots of Notes on this Mac.",
    "unprotect": "Remove this notebook’s local lock in Lots of Notes.",
    "unlockNotebook": "Unlock this notebook in Lots of Notes on this Mac.",
    "protectNote": "Protect this note in Lots of Notes on this Mac.",
    "unprotectNote": "Remove this note’s local lock in Lots of Notes.",
    "unlockNote": "Unlock this note in Lots of Notes on this Mac.",
    "reviewLocks": "Show the names of locally protected notes and notebooks in Lots of Notes.",
    "recover": "Reset unreadable Lots of Notes privacy settings on this Mac."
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
