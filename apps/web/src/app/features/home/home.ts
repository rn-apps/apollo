import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  signal,
} from '@angular/core';
import { RnfButton } from '@rn-forge/ng-tailwind';
import { livezList } from '../../api/client';

export type ApiState = 'connecting' | 'connected' | 'unavailable';

/** The Apollo home: brand plus whether the API's liveness probe answers. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RnfButton],
  selector: 'app-home',
  templateUrl: './home.html',
})
export class Home implements OnInit {
  protected readonly state = signal<ApiState>('connecting');

  ngOnInit(): void {
    void this.check();
  }

  protected retry(): void {
    void this.check();
  }

  private async check(): Promise<void> {
    this.state.set('connecting');
    try {
      const { data } = await livezList({ throwOnError: true });
      this.state.set(data?.['status'] === 'pass' ? 'connected' : 'unavailable');
    } catch {
      this.state.set('unavailable');
    }
  }
}
