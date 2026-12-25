// @DOC Browser scenario "native-menu-fallback": the browser's right-click menu stays on a page without a menu renderer (login), and the framework menu replaces it on a page with one (admin).
/* global MouseEvent */
const LOGIN_PROBE = { thread: "login", path: "/session.json", reason: "the login page's session probe before login; route.session answers 401 by design" };

export default async function nativeMenuFallback(check) {
    const { page } = check;
    // dispatchEvent answers false when a listener prevented the native menu.
    const nativeMenuStays = (locator) => locator.evaluate((element) => element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 50, clientY: 50 })));

    check.expectUnauthenticated(LOGIN_PROBE);
    check.step("login page: no renderer, the native menu stays");
    await page.goto(check.url("login", "/"));
    const loginRoot = page.locator(".v-application .v-main").first();
    await loginRoot.waitFor({ state: "visible" });
    if (!(await nativeMenuStays(loginRoot))) throw new Error("the login page renders no context menu, but right-click suppresses the native one");

    await check.login();
    check.step("admin page: the framework menu opens");
    await page.goto(check.url("admin", "/"));
    const bar = page.locator("#home .v-app-bar").first();
    await bar.waitFor({ state: "visible" });
    if (await nativeMenuStays(bar)) throw new Error("the admin page renders the context menu, but right-click leaves the native one");
    await page.locator(".context-menu-list").first().waitFor({ state: "visible" });
}
