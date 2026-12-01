// A Windows pop-up, from WSL. Anywhere without powershell.exe it silently does nothing.
import { spawn } from 'node:child_process';

/** The message is kept to characters that cannot leave a PowerShell single-quoted string. */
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
