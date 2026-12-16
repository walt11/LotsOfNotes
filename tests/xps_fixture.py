"""Generate two XPS pages with a resource dictionary and a gradient, entirely in memory."""
import io
import sys
import zipfile


def fixture(oxps=False):
    ns = 'http://schemas.openxps.org/oxps/v1.0' if oxps else 'http://schemas.microsoft.com/xps/2005/06'
    archive = io.BytesIO()
    with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('_rels/.rels', f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="R1" Type="{ns}/fixedrepresentation" Target="/Doc.fdseq"/></Relationships>')
        z.writestr('Doc.fdseq', f'<FixedDocumentSequence xmlns="{ns}"><DocumentReference Source="D/Pages.fdoc"/></FixedDocumentSequence>')
        z.writestr('D/Pages.fdoc', f'<FixedDocument xmlns="{ns}"><PageContent Source="1.fpage"/><PageContent Source="2.fpage"/></FixedDocument>')
        for page,w,h,color in [(1,200,100,'#FFFF0000'),(2,100,200,'#FF0000FF')]:
            z.writestr(f'D/{page}.fpage', f'''<FixedPage xmlns="{ns}" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" Width="{w}" Height="{h}" xml:lang="en-US">
              <FixedPage.Resources><ResourceDictionary>
                <SolidColorBrush x:Key="paper" Color="{color}"/>
              </ResourceDictionary></FixedPage.Resources>
              <Path Fill="{{StaticResource paper}}" Data="M0,0 L{w},0 {w},{h} 0,{h} Z"/>
              <Path Data="M10,10 L50,10 50,30 10,30 Z"><Path.Fill>
                <LinearGradientBrush StartPoint="10,10" EndPoint="50,10" MappingMode="Absolute">
                  <LinearGradientBrush.GradientStops><GradientStop Offset="0" Color="#FF000000"/>
                  <GradientStop Offset="1" Color="#FFFFFFFF"/></LinearGradientBrush.GradientStops>
                </LinearGradientBrush>
              </Path.Fill></Path>
            </FixedPage>''')
    return archive.getvalue()


if __name__ == '__main__':
    sys.stdout.buffer.write(fixture('--oxps' in sys.argv))
