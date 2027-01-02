"""Original studio stills for the Qingzhu mobile design study.
Run in Blender 5.x, e.g. blender -b -t 6 -P objects.py -- water journal
With no names render all. Setting QZ_DRAFT=1 keeps trial output under .checks.
"""
from pathlib import Path
from math import asin, pi, sin, cos, radians as rad, sqrt
from mathutils import Vector, Euler
import bpy
import os
import sys

ops = bpy.ops
scene = bpy.context.scene
DRAFT = bool(os.environ.get('QZ_DRAFT'))
root = Path(__file__).resolve().parents[2]
folder = root / ('.checks/clay' if DRAFT else 'study/images')
folder.mkdir(exist_ok=True, parents=True)


def linear(c):
    v = c / 255
    return v / 12.92 if v < .04045 else ((v + .055) / 1.055) ** 2.4


def rgb(code):
    return tuple(linear(int(code[i:i+2], 16)) for i in (0,2,4))+(1,)


def material(name, color, rough=.31, metal=0, coat=.23, glass=0):
    m = bpy.data.materials.new(name)
    if not m.node_tree: m.use_nodes=True
    s = m.node_tree.nodes.get('Principled BSDF')
    s.inputs['Base Color'].default_value = rgb(color)
    s.inputs['Roughness'].default_value = rough
    s.inputs['Metallic'].default_value = metal
    s.inputs['Coat Weight'].default_value = coat
    s.inputs['Coat Roughness'].default_value = .16
    s.inputs['Transmission Weight'].default_value = glass
    s.inputs['IOR'].default_value = 1.42
    return m


def aim(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat('-Z','Y').to_euler()


def light(loc, watts, size, tint, thickness=None):
    ops.object.light_add(type='AREA',location=loc)
    a=bpy.context.object
    a.data.energy=watts
    a.data.color=rgb(tint)[:3]
    a.data.shape='RECTANGLE' if thickness else 'DISK'
    a.data.size=size
    if thickness: a.data.size_y=thickness
    aim(a, (0,0,0))


def configure():
    scene.render.engine='CYCLES'
    scene.cycles.samples=8 if DRAFT else 56
    scene.cycles.use_denoising=True
    scene.cycles.max_bounces=10
    scene.cycles.transmission_bounces=9
    prefs=bpy.context.preferences.addons['cycles'].preferences
    try:
        prefs.compute_device_type='OPTIX'
        prefs.get_devices()
        for dev in prefs.devices: dev.use=dev.type=='OPTIX'
        if any(dev.use for dev in prefs.devices): scene.cycles.device='GPU'
    except (TypeError, RuntimeError): pass
    scene.render.image_settings.file_format='PNG'
    scene.render.image_settings.color_mode='RGBA'
    scene.render.resolution_percentage=100
    scene.render.film_transparent=True
    scene.render.use_persistent_data=True
    scene.view_settings.view_transform='Khronos PBR Neutral'
    scene.view_settings.exposure=-.63
    if not scene.world.node_tree: scene.world.use_nodes=True
    bg=scene.world.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value=(.73,.84,1,1)
    bg.inputs['Strength'].default_value=.49


def clear():
    ops.object.select_all(action='SELECT')
    ops.object.delete(use_global=False)


def studio(size, pitch, yaw, target):
    t=rad(pitch)
    a=rad(yaw)
    at=Vector((0,0,target))
    ops.object.camera_add(location=at+Vector((sin(a)*cos(t),-cos(a)*cos(t),sin(t)))*12)
    cam=bpy.context.object
    cam.data.type='ORTHO'
    cam.data.ortho_scale=size
    aim(cam,at)
    scene.camera=cam
    light((-4,-4,6.5),760,4.5,'FFF5DE')
    light((4,3,5),980,3.2,'FFF5DC')
    light((3,-4,1),175,3,'DDEEFF',1.2)
    light((-4,.5,.5),150,1,'CAE7FF',4.5)


# Models use a local XZ drawing plane, facing the camera along -Y.
def finish(obj, m, rot=(0,0,0), bevel=0, smooth=True, parent=None):
    if m: obj.data.materials.append(m)
    obj.rotation_euler=Euler(tuple(map(rad,rot)))
    if smooth:
        for poly in obj.data.polygons: poly.use_smooth=True
    if bevel:
        b=obj.modifiers.new('Rolled edge','BEVEL')
        b.width=bevel
        b.segments=7
        b.harden_normals=True
        obj.modifiers.new('Weighted normals','WEIGHTED_NORMAL')
    obj.parent=parent
    return obj


def group(pos=(0,0,0),rot=(0,0,0),parent=None):
    obj=bpy.data.objects.new('Assembly',None)
    scene.collection.objects.link(obj)
    obj.location=pos
    obj.rotation_euler=Euler(tuple(map(rad,rot)))
    obj.parent=parent
    return obj


def ball(p,r,m,rot=(0,0,0),parent=None):
    ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=32, location=p)
    o=bpy.context.object
    o.scale=(r,r,r) if isinstance(r,(int,float)) else r
    return finish(o,m,rot,parent=parent)


def block(p,dim,m,b=.06,rot=(0,0,0),parent=None):
    ops.mesh.primitive_cube_add(size=1,location=p)
    o=bpy.context.object
    for v in o.data.vertices:
        for i in range(3): v.co[i]*=dim[i]
    return finish(o,m,rot,min(b,min(dim)*.496),parent=parent)


def cyl(p,r,h,m,b=.025,rot=(0,0,0),parent=None,ends=None):
    if ends:
        ops.mesh.primitive_cone_add(vertices=80,radius1=ends[0],radius2=ends[1],depth=h,location=p)
    else: ops.mesh.primitive_cylinder_add(vertices=96,radius=r,depth=h,location=p)
    return finish(bpy.context.object,m,rot,min(b,h*.48),parent=parent)


def hoop(p,r,t,m,rot=(0,0,0),parent=None):
    ops.mesh.primitive_torus_add(major_segments=96,minor_segments=18,major_radius=r,minor_radius=t,location=p)
    return finish(bpy.context.object,m,rot,parent=parent)


def geom(v,f,m,parent=None,b=.0):
    mesh=bpy.data.meshes.new(m.name)
    mesh.from_pydata(v,[],f)
    mesh.update()
    obj=bpy.data.objects.new(m.name,mesh)
    scene.collection.objects.link(obj)
    return finish(obj,m,bevel=b,parent=parent)


def lathe(profile,m,parent=None):
    n=96
    v=[(r*cos(2*pi*i/n),r*sin(2*pi*i/n),z) for r,z in profile for i in range(n)]
    f=[]
    for j in range(len(profile)-1):
        for i in range(n):
            k=j*n+i
            l=j*n+(i+1)%n
            f.append((k,l,l+n,k+n))
    return geom(v,f,m,parent)


def line(a,b,r,m,parent=None):
    dist=Vector(b)-Vector(a)
    o=cyl((Vector(a)+Vector(b))/2,r,dist.length,m,0,parent=parent)
    o.rotation_euler=dist.to_track_quat('Z','Y').to_euler()
    ball(a,r,m,parent=parent)
    ball(b,r,m,parent=parent)


def solid(path,h,m,parent=None,b=.02):
    n=len(path)
    v=[(x,y,z) for y in (-h/2,h/2) for x,z in path]
    f=[tuple(range(n)),tuple(range(n*2-1,n-1,-1))]+[(i,i+n,n+(i+1)%n,(i+1)%n) for i in range(n)]
    return geom(v,f,m,parent,b)


def tile(p,w,h,t,r,m,parent=None,b=.045):
    outline=[]
    for k in range(4):
        x0=(w/2-r)*(1 if k in (0,3) else -1)
        z0=(h/2-r)*(1 if k<2 else -1)
        for i in range(13):
            a=(k+i/12)*pi/2
            outline.append((x0+r*cos(a),z0+r*sin(a)))
    return solid(outline,t,m,group(p,parent=parent),min(b,t*.49))


def twinkle(p,r,m,parent=None):
    path=[]
    for i in range(64):
        t=2*pi*i/64
        path.append((r*cos(t)**3*.84,r*sin(t)**3))
    solid(path,r*.36,m,group(p,parent=parent),r*.14)


def leaf(p,dim,m,rot,parent=None):
    o=ball(p,dim,m,rot,parent)
    for v in o.data.vertices:
        z=v.co.z
        v.co.x*=sqrt(max(0,1-z*z*.93))
        v.co.y+=z*z*.6
    return o


configure()
cream=material('Porcelain','FFF5D9')
snow=material('Opal','FCFEFC')
honey=material('Anodised gold','FFA72A',.23,.35)
brass=material('Champagne','FFCE73',.24,.58)
marigold=material('Mango','FFB51B',.21)
clay=material('Terracotta','FF6343')
coral=material('Salmon','F87352',.32)
green=material('Juniper','016850')
jade=material('Jade','00AC87',.24,coat=.44)
mint=material('Mint','97EAC3')
leafgreen=material('Leaf','83CC3F')
ice=material('Frost','89E0FF',.21,coat=.45,glass=.32)
bay=material('Aegean','348BCF')
indigo=material('Indigo','5453A3')
lilac=material('Lavender','A495FF')
ink=material('Ink','102D3A')
glass=material('Blue glass','BAF3FF',.09,coat=.17,glass=.96)
sea=material('Water','00BEF7',.13,glass=.38)
walnut=material('Wood','80401D')


def water():
    jar=group((-.12,0,0),(0,-5,0))
    lathe([(.0001,-.95),(.58,-.95),(.65,-.94),(.7,-.89),(.72,-.82),(.86,.94),(.858,.96),(.85,.98),(.822,.99),(.79,.982),(.785,.95),(.64,-.73),(.62,-.77),(.58,-.79),(.0001,-.79)],glass,jar)
    lathe([(.0001,-.78),(.595,-.78),(.63,-.72),(.725,.285),(.72,.325),(.7,.345),(.65,.32),(.0001,.31)],sea,jar)
    hoop((0,0,.96),.82,.032,ice,parent=jar)
    hoop((0,0,-.88),.675,.034,ice,parent=jar)
    for x,y,z,rot in [(-.27,-.25,.37,(10,-15,15)),(.24,.08,.36,(-22,29,-5)),(-.18,.32,.4,(30,15,20))]:
        block((x,y,z),(.47,.44,.47),ice,.10,rot,jar)
    for x,z,r in [(-.1,-.5,.05),(-.25,-.23,.076),(.34,-.36,.04),(.22,-.14,.06)]:
        ball((x,-.56,z),r,glass,parent=jar)
    drop=group((.96,-.45,-.56),(3,10,0))
    lathe([(.001,-.31),(.13,-.29),(.22,-.23),(.28,-.13),(.29,-.02),(.27,.075),(.2,.19),(.09,.36),(.02,.48),(.001,.49)],sea,drop)
    ball((-.125,-.252,.05),(.038,.014,.084),snow,(0,22,0),drop)
    return 2.72,20,13,.02


def meal():
    lathe([(.001,-.8),(.38,-.8),(.5,-.76),(.7,-.63),(.85,-.45),(.96,-.2),(1.005,.04),(1,.11),(.97,.135),(.935,.13),(.91,.07),(.8,-.22),(.001,-.58)],jade)
    cyl((0,0,-.82),.43,.13,green,.04)
    hoop((0,0,.108),.975,.038,cream)
    hoop((0,0,-.065),.985,.028,mint)
    ball((0,0,.03),(.93,.92,.24),cream)
    for a in range(9):
        t=a*.79
        ball((-.34+.35*cos(t),-.21+.34*sin(t),.24),(.29,.253,.09),snow)
    ball((-.3,-.23,.26),(.38,.38,.25),material('Yolk','FF8408',.2))
    for x,y,z in [(.23,.4,.28),(-.06,.61,.3),(-.3,.6,.23)]:
        ball((x,y,z),.222,clay)
        for i in range(3): leaf((x+.056*cos(i*2.1),y+.056*sin(i*2.1),z+.21),(.045,.026,.094),green,(50,0,i*120))
    for i in range(4):
        x=.39+.095*i
        leaf((x,-.4+.21*i,.27),(.18,.09,.405),leafgreen if i%2==0 else green,(-30-i*6,27,-5+i*6))
    for x in [.38,.57]:
        cyl((x+.13,.52,.715),.052,1.5,walnut,rot=(-5,29,7))
        cyl((x+.42,.614,1.24),.054,.087,brass,rot=(-5,29,7))
    return 2.85,28,15,.2


def toast():
    crust=material('Toasted crust','AD541D')
    crumb=material('Brioche','FFCE7A')
    for j in range(2):
        loaf=group(((.1 if j else -.2),.27-.49*j,0),(-16,8 if j else -18,-20))
        tile((0,0,-.09),1.526,1.526,.39,.228,crust,loaf,.115)
        tile((0,0,.607),1.743,.68,.392,.311,crust,loaf,.116)
        tile((0,-.184,-.088),1.378,1.398,.064,.17,crumb,loaf,.031)
        tile((0,-.184,.59),1.584,.565,.064,.258,crumb,loaf,.03)
    ball((0,-.234,0),(.542,.087,.534),snow,parent=loaf)
    for i in range(8):
        a=i*.785
        ball((.33*cos(a),-.24,.335*sin(a)),(.244+.028*sin(a*4),.087,.222),snow,parent=loaf)
    ball((-.02,-.283,.028),(.32,.194,.32),marigold,parent=loaf)
    return 2.61,11,-4,0


def dinner():
    plate=group((0,0,-.358),(12,0,-17))
    block((0,0,0),(2.15,1.713,.246),indigo,.119,parent=plate)
    block((0,0,.12),(1.995,1.525,.072),cream,.033,parent=plate)
    for j in range(2):
        sushi=group((-.479+j*.93,.05,.208),(0,0,-12),plate)
        block((0,0,.26),(.83,1.24,.548),snow,.247,parent=sushi)
        block((0,0,.551),(.907,1.398,.526),coral if j==0 else marigold,.22,parent=sushi)
        if j==0:
            for n in range(3):
                block((0,-.381+n*.335,.79),(.669,.082,.065),cream,.031,(0,0,-18),sushi)
        else:
            block((0,0,.4),(.925,.392,.871),ink,.155,parent=sushi)
    return 2.901,24,12,.08


def donut():
    dough=material('Baked dough','D3802B')
    glaze=material('Berry glaze','FF719A',.27,coat=.36)
    p=group(rot=(43,8,-14))
    hoop((0,0,0),.673,.394,dough,parent=p)
    hoop((0,0,.122),.673,.362,glaze,parent=p)
    for j in range(29):
        a=j*.94
        r=.673+.185*sin(j*4.5)
        z=.122+sqrt(.362**2-(r-.673)**2)
        ball((r*cos(a),r*sin(a),z),(.105,.04,.04),[snow,marigold,mint,indigo][j%4],(0,0,j*72),p)
    return 2.406,4,-5,.035


def sky(moon):
    if moon:
        # Two circular arcs meeting at the crescent tips.
        ang=1.066
        outline=[(.821*cos(ang+(2*pi-2*ang)*i/52),.821*sin(ang+(2*pi-2*ang)*i/52)) for i in range(53)]
        offset=.54
        r=sqrt((offset-.821*cos(ang))**2+(.821*sin(ang))**2)
        theta=pi/2+asin((offset-.821*cos(ang))/r)
        outline += [(offset+r*cos(2*pi-theta-(2*pi-2*theta)*i/46),r*sin(2*pi-theta-(2*pi-2*theta)*i/46)) for i in range(1,46)]
        solid(outline,.37,marigold,group((-.18,.08,.155),(0,17,-6)),.135)
        twinkle((.32,-.05,.405),.147,brass)
        twinkle((.859,.01,.78),.132,marigold)
        c=material('Dusk','A4BAF9')
    else:
        sun=group((-.18,.07,.16))
        ball((0,0,0),(.616,.39,.616),marigold,parent=sun)
        for i in range(8):
            a=i*pi/4
            line((.78*sin(a),0,.78*cos(a)),(.92*sin(a),0,.92*cos(a)),.064,honey,sun)
        c=snow
    cloud=group((.21,-.32,-.43))
    for x,y,z,r in [(-.45,0,0,.29),(-.16,.06,.12,.39),(.17,.02,.18,.414),(.49,0,.01,.277),(.08,-.11,-.015,.316)]:
        ball((x,y,z),r,c,parent=cloud)
    ball((0,.01,-.08),(.68,.34,.238),c,parent=cloud)
    return 2.42,10,11,.04 if moon else .16


def book(parent,cover=green):
    tile((0,0,0),1.45,1.79,.45,.16,cover,parent,.077)
    tile((.055,-.01,0),1.395,1.69,.295,.119,cream,parent)
    block((-.54,-.23,0),(.048,.018,1.68),mint,.008,parent=parent)
    block((.47,-.226,0),(.088,.042,1.79),jade,.021,parent=parent)
    block((.14,-.05,-.933),(.178,.026,.263),honey,.015,parent=parent)


def journal():
    o=group((-.02,0,.0),(-6,9,-32))
    book(o)
    tile((0,-.251,.22),.658,.52,.05,.084,cream,o,.019)
    block((0,-.28,.29),(.4,.01,.04),green,.005,parent=o)
    block((-.065,-.28,.15),(.27,.01,.035),jade,.004,parent=o)
    return 2.43,17,0,.0


def pencil(pos,rot,parent):
    p=group(pos,rot,parent)
    cyl((0,0,0),.128,1.22,marigold,.018,parent=p)
    cyl((0,0,.635),.135,.14,brass,parent=p)
    cyl((0,0,.758),.126,.17,clay,.05,parent=p)
    cyl((0,0,-.728),.125,.25,cream,.01,parent=p,ends=(.032,.13))
    cyl((0,0,-.865),.05,.12,ink,.006,parent=p,ends=(.004,.06))


def pad(task):
    o=group((-.07,0,0),(-8,7 if task else -9,-22))
    tile((0,0,0),1.41,1.72,.225,.175,coral if task else honey,o,.07)
    tile((0,-.142,0),1.236,1.532,.119,.116,cream,o)
    if task:
        tile((0,-.235,.759),.69,.325,.15,.127,honey,o,.05)
        for i in range(2):
            z=.35-i*.34
            block((-.365,-.22,z),(.17,.078,.165),coral,.065,parent=o)
            block((.121,-.222,z),(.528,.068,.092),walnut,.04,parent=o)
        check=group((.489,-.35,-.46),(0,-9,15),o)
        cyl((0,0,0),.506,.204,jade,.079,(90,0,0),check)
        line((-.239,-.125,.012),(-.072,-.125,-.156),.072,snow,check)
        line((-.072,-.125,-.156),(.232,-.125,.161),.072,snow,check)
    else:
        for i in range(4): hoop((-.424+i*.28,-.108,.79),.173,.046,green,(0,90,0),o)
        for i in range(3):
            block((-.106,-.212,.334-i*.25),(.73-i*.064,.05,.065),brass,.015,parent=o)
        pencil((.47,-.39,-.073),(0,38,13),o)
    return 2.51,14,1,0


def recall():
    base=group((-.2,.28,-.065),(-12,-11,-20))
    base.scale=(.85,)*3
    book(base,bay)
    p=group((.051,-.29,.24),(-9,-6,-7))
    hoop((0,0,0),.545,.1,brass,(90,0,0),p)
    ball((0,0,0),(.528,.127,.528),glass,parent=p)
    block((.407,0,-.482),(.207,.22,.33),honey,.07,rot=(0,-42,0),parent=p)
    block((.694,0,-.793),(.271,.259,.738),ink,.13,rot=(0,-42,0),parent=p)
    return 2.55,14,0,-.06


def week():
    o=group((0,0,0),(-10,-3,-23))
    tile((0,0,0),1.857,1.56,.46,.226,indigo,o,.11)
    tile((0,-.2,.0),1.775,1.52,.263,.192,snow,o,.08)
    tile((0,-.263,.523),1.801,.502,.2,.12,lilac,o,.066)
    for x in [-.485,.485]:hoop((x,-.154,.733),.271,.066,brass,(0,90,0),o)
    for i,h in enumerate([.383,.56,.748]):
        block((-.424+i*.424,-.357,-.533+h/2),(.262,.084,h),[honey,jade,indigo][i],.042,parent=o)
    return 2.53,14,0,.05


def watch():
    p=group((-.05,0,-.07),(-9,10,-19))
    face=(90,0,0)
    cyl((0,0,0),.878,.548,coral,.137,face,p)
    cyl((0,-.255,0),.75,.083,cream,.025,face,p)
    cyl((0,0,.916),.109,.231,honey,parent=p)
    cyl((0,0,1.03),.24,.166,brass,.053,parent=p)
    cyl((.662,0,.659),.131,.218,clay,.051,(0,45,0),p)
    for i in range(12):
        a=i*pi/6
        block((.6*sin(a),-.31,.6*cos(a)),(.047,.04,.107 if i%3==0 else .062),ink,.018,(0,i*30,0),p)
    line((0,-.321,0),(.297,-.321,.341),.046,clay,p)
    line((0,-.332,0),(-.272,-.332,.172),.066,ink,p)
    ball((0,-.352,0),.103,honey,parent=p)
    return 2.375,14,0,.06


def companion():
    resin=material('Jade resin','00A88A',.21,coat=.53,glass=.25)
    o=group((-.03,0,-.116),(-6,5,-13))
    body=ball((0,0,0),(1.028,.705,.793),resin,parent=o)
    for v in body.data.vertices:
        for i in range(3):
            n=v.co[i]
            v.co[i]=(1 if n>0 else -1)*abs(n)**.78
    tail=group((-.494,.009,-.522),(0,32,0),o)
    lathe([(.001,-.476),(.061,-.472),(.116,-.407),(.228,-.164),(.311,.072),(.325,.242),(.001,.45)],resin,tail)
    for x in [-.276,.276]:
        ball((x,-.697,.01),(.078,.041,.161),cream,(0,0,0),o)
    leaf((-.23,-.026,.894),(.167,.111,.331),leafgreen,(-14,-60,16),o)
    leaf((.173,-.026,.98),(.206,.128,.411),mint,(19,43,-10),o)
    twinkle((.946,-.014,.693),.271,marigold)
    return 2.73,8,0,.042


# Bottom navigation. Front-facing geometry mirrors the 28-unit outlines in Glyph.tsx.
# Use a small camera angle so depth is visible without changing the identifying marks.
def nav_calendar():
    p=group((0,0,-.065),(-3,0,-10))
    tile((0,0,0),1.99,1.83,.46,.45,jade,p,.14)
    tile((0,-.202,-.254),1.92,1.295,.22,.344,snow,p,.09)
    for x in [-.506,.506]:
        line((x,-.244,.745),(x,-.244,1.059),.104,brass,p)
    cyl((0,-.33,-.255),.273,.101,jade,.048,(90,0,0),p)
    return 2.42,10,0,.02


def nav_stopwatch():
    p=group((0,0,-.116),(-4,0,-10))
    face=(90,0,0)
    cyl((0,0,.932),.118,.24,honey,parent=p)
    cyl((0,0,1.109),.28,.214,brass,.071,parent=p)
    cyl((.714,0,.714),.145,.244,green,.067,(0,45,0),p)
    cyl((0,0,0),.917,.512,jade,.147,face,p)
    cyl((0,-.231,0),.734,.105,cream,.044,face,p)
    line((0,-.307,0),(-.332,-.307,.201),.069,ink,p)
    line((0,-.326,0),(.343,-.326,.397),.066,coral,p)
    ball((0,-.355,0),.109,honey,parent=p)
    return 2.47,10,0,.042


def nav_assistant():
    p=group((0,0,-.147),(-3,0,-7))
    resin=material('Sprout enamel','04AC8A',.235,coat=.46,glass=.13)
    body=ball((0,0,0),(1.045,.564,.744),resin,parent=p)
    for v in body.data.vertices:
        for i,n in enumerate(v.co):
            v.co[i]=(1 if n>0 else -1)*abs(n)**.79
    tail=group((-.512,.009,-.5),(0,34,0),p)
    lathe([(.001,-.501),(.063,-.498),(.118,-.431),(.24,-.134),(.324,.186),(.001,.39)],resin,tail)
    for x in [-.303,.303]:
        ball((x,-.568,.028),(.089,.056,.178),cream,parent=p)
    leaf((-.225,0,.866),(.189,.137,.357),leafgreen,(-14,-58,16),p)
    leaf((.211,0,.944),(.216,.151,.408),mint,(16,46,-8),p)
    return 2.48,7,0,.016


def nav_grid():
    p=group(rot=(-4,0,-8))
    # Three rounded tiles and one circular lens in the upper right.
    for x,z,m in [(-.546,.546,jade),(-.546,-.546,green),(.546,-.546,jade)]:
        tile((x,0,z),.908,.908,.47,.274,m,p,.148)
    ball((.546,-.023,.546),(.456,.31,.456),marigold,parent=p)
    return 2.43,10,0,0


def nav_profile():
    p=group(rot=(-5,0,-7))
    ball((0,0,.458),(.564,.476,.565),marigold,parent=p)
    # A single convex shoulder arc over a gently rounded plinth.
    path=[(.987*cos(pi*i/56),-.828+.568*sin(pi*i/56)) for i in range(57)]
    for side in [-1,1]:
        for j in range(1,17):
            t=j*pi/32
            a=pi+t if side<0 else 1.5*pi+t
            path.append((side*.792+.195*cos(a),-.828+.195*sin(a)))
    solid(path,.68,jade,p,.169)
    return 2.46,10,0,0


def nav_tasks():
    p=group(rot=(-3,0,-9))
    tile((0,0,0),1.94,1.94,.51,.53,jade,p,.148)
    line((-.46,-.265,.024),(-.108,-.265,-.303),.105,snow,p)
    line((-.108,-.265,-.303),(.47,-.265,.334),.105,snow,p)
    return 2.44,10,0,0


icons={'breakfast':toast,'dinner':dinner,'snack':donut, 'water':water, 'meal':meal, 'sleep':lambda: sky(True), 'journal':journal,
       'nav-home':nav_calendar, 'nav-focus':nav_stopwatch, 'nav-ai':nav_assistant,
       'nav-browse':nav_grid, 'nav-mine':nav_profile, 'nav-tasks':nav_tasks,
       'task':lambda: pad(True), 'focus':watch, 'note':lambda: pad(False),
       'recall':recall, 'week':week, 'morning':lambda: sky(False), 'companion':companion}
selected=sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else list(icons)
for name in selected:
    clear()
    studio(*icons[name]())
    scene.render.resolution_x=scene.render.resolution_y=200 if DRAFT else 512 if name=='companion' else 288
    scene.render.filepath=str(folder/(name+'.png'))
    ops.render.render(write_still=True)
    print('Rendered',name,flush=True)
