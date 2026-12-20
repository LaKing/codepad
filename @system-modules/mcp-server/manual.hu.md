### MCP szerver

Az MCP szerver alkalmazáseszközöket tesz elérhetővé külső MI-kliensek számára. A helyi és a távoli hozzáférés a telepítéstől függően eltérően konfigurálható.

A kliens csak azokat az eszközöket látja és használja, amelyeket a fiókod engedélyez. Az általános eszközöket mindenki használhatja, például a dátumot és az időt, a saját fiókodat és azokat az adatokat, amelyeket a gyűjteményjogosultságaid engednek. A rendszer- és fejlesztői eszközökhöz fejlesztői jogosultság vagy adatbázis-adminisztráció kell. A sémaszerkesztéshez fejlesztői jogosultság kell. Ha egy adminisztrátor elvesz egy jogosultságot, az eszköz a következő kérésnél eltűnik.

Csatlakozáskor a kliens rövid útmutatást kap az alkalmazásról. A kliens promptokat és erőforrásokat is listázhat és megnyithat, például előkészített munkalépéseket és dokumentumokat. Csak azokat látja és nyitja meg, amelyeket a fiókod engedélyez.

A fiókoddal csatlakoztatott távoli kliens (OAuth) a saját jogosultságaiddal hozhat létre, módosíthat, másolhat, archiválhat és állíthat vissza dokumentumokat. Az egyes változtatásokhoz nem kér megerősítést. Dokumentumot nem törölhet: helyette archiválja, és te visszaállíthatod. Nem írhat felül dokumentumot olyan gyűjteményben, amely nem tárol verziókat, nem távolíthat el mezőt vagy gyűjteményt, nem módosíthat képletet vagy gyűjteményjogosultságot, és nem törölhet vagy szinkronizálhat hálózatot. Ezeket a változtatásokat az alkalmazásban végezd el. A sémaszerkesztéshez fejlesztői jogosultság kell. A szerver a távoli kliens minden változtatását rögzíti a naplóban, a fiókoddal és a klienssel együtt.
