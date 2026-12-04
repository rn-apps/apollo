import { Pipe, PipeTransform } from '@angular/core';
import {
  bytes,
  duration,
  QualityInfo,
  quality,
  relative,
  time,
} from './format';

/** Formats whole seconds as a duration. */
@Pipe({ name: 'duration', pure: true })
export class DurationPipe implements PipeTransform {
  transform(seconds: number | null | undefined): string {
    return duration(seconds);
  }
}

/** Formats seconds precisely, for trim. */
@Pipe({ name: 'time', pure: true })
export class TimePipe implements PipeTransform {
  transform(seconds: number | null | undefined): string {
    return time(seconds);
  }
}

/** Formats a byte count. */
@Pipe({ name: 'bytes', pure: true })
export class BytesPipe implements PipeTransform {
  transform(value: number | null | undefined): string {
    return bytes(value);
  }
}

/** Formats audio quality. */
@Pipe({ name: 'quality', pure: true })
export class QualityPipe implements PipeTransform {
  transform(q: QualityInfo | null | undefined): string {
    return quality(q);
  }
}

/** Formats an instant relative to now. */
@Pipe({ name: 'relative', pure: true })
export class RelativePipe implements PipeTransform {
  transform(at: string | Date | null | undefined): string {
    return relative(at);
  }
}
