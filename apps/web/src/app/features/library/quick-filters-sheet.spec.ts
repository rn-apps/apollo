import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideRnForgeCoreConfig } from '@rn-forge/ng/core';
import { RnfModals } from '@rn-forge/ng-tailwind';
import { provideApiClient } from '../../core/api-client';
import { QuickFiltersSheet } from './quick-filters-sheet';

describe('quick filters sheet', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideRnForgeCoreConfig({ appName: 'apollo' }),
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
  });

  it('S5.1.7: done', async () => {
    const next = async () => {
      await TestBed.inject(ApplicationRef).whenStable();
      await new Promise((r) => setTimeout(r));
    };
    TestBed.inject(RnfModals).open(QuickFiltersSheet, {
      size: 'drawer',
      side: 'start',
    });
    await next();
    for (const req of TestBed.inject(HttpTestingController).match(() => true)) {
      req.flush({ field: 'genres', truncated: false, total: 0, values: [] });
    }
    await next();
    Array.from(document.body.querySelectorAll('button'))
      .find((b) => b.textContent?.trim() === 'Done')!
      .click();
    await next();
    expect(document.body.querySelector('[role=dialog]')).toBeNull();
  });
});
