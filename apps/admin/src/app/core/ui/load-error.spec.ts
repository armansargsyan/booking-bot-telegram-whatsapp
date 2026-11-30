import { TestBed } from '@angular/core/testing';
import { click, one, text } from '../testing/dom';
import { LoadError } from './load-error';

describe('LoadError', () => {
  async function render(level?: 2 | 3) {
    const fixture = TestBed.createComponent(LoadError);
    fixture.componentRef.setInput('heading', "Couldn't load the services");
    if (level) fixture.componentRef.setInput('level', level);
    const retry = vi.fn();
    fixture.componentInstance.retry.subscribe(retry);
    await fixture.whenStable();
    return { el: fixture.nativeElement as HTMLElement, retry };
  }

  it('announces what failed and retries on request', async () => {
    const { el, retry } = await render();
    expect(one('[role="alert"]', el)).not.toBeNull();
    expect(text(one('h2', el))).toBe("Couldn't load the services");
    expect(text(el)).toContain("The server didn't answer as expected.");

    await click(one('button', el));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('uses the heading level that fits the page', async () => {
    const { el } = await render(3);
    expect(one('h2', el)).toBeNull();
    expect(text(one('h3', el))).toBe("Couldn't load the services");
  });
});
