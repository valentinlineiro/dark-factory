// What the user sees outside the run folder: terminal text and the Windows pop-up.
import { spawn } from 'node:child_process';
import { join } from 'node:path';

/** Output can quote a model or a container: no escape sequences reach the terminal. Lines and tabs stay. */
export const printable = (text: string) => text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ' ');

/** A pop-up from WSL; anywhere without powershell.exe it silently does nothing. The message is kept to characters that cannot leave a PowerShell single-quoted string. */
export const popupScript = (message: string) => `Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$n = New-Object System.Windows.Forms.NotifyIcon
$n.Icon = [System.Drawing.SystemIcons]::Information
$n.Visible = $true
$n.ShowBalloonTip(10000, 'dark-factory', '${message.replace(/[^A-Za-z0-9 .:_-]/g, '')}', 'Info')
Start-Sleep -Seconds 8
$n.Dispose()`;

export function popup(message: string): void {
  const encoded = Buffer.from(popupScript(message), 'utf16le').toString('base64');
  // Detached: the factory does not wait for the pop-up to close, and may exit first.
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
}

/** The user's own hook: `<home>/on-stop`, if it is there, with no arguments. The factory neither waits for it nor minds that it fails. */
export function onStop(home: string): void {
  const child = spawn(join(home, 'on-stop'), [], { detached: true, stdio: 'ignore' });
  child.on('error', () => {}); // missing or not executable
  child.unref();
}
