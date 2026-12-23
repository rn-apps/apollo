import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Shell } from './shell/shell';

/** The application root: every route renders inside the shell. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, Shell],
  selector: 'app-root',
  templateUrl: './app.html',
})
export class App {}
